import {
  MessageType,
  PermissionFlagsBits,
  type GuildBasedChannel,
  type Message,
  type Webhook,
} from "discord.js";
import createLogger from "./logger.ts";

const logger = createLogger("LinkRewrite");
// Keep only in-flight requests. A later message must be able to recover if a
// webhook is deleted or a lookup fails.
const webhookLookups = new Map<string, Promise<Webhook>>();
// Track the bot avatar applied in this process so existing webhooks are updated
// once and again if Tingle's avatar changes.
const webhookAvatars = new Map<string, string>();
const webhookName = "Tingle Link Rewriter";
const unknownMessageCode = 10008;
// Discord accepts webhook usernames up to 80 characters.
const maxWebhookUsernameLength = 80;
const usernameCredit = " (Tingle)";
// Embed-fixer directory and alternatives:
// https://gist.github.com/Lexedia/bbbde4dbbf628b0bfe8476a96a977a8f
const domains = new Map([
  ["x.com", "vxtwitter.com"],
  ["twitter.com", "vxtwitter.com"],
  ["instagram.com", "oginstagram.com"],
  ["bsky.app", "bskx.app"],
  ["pixiv.net", "phixiv.net"],
  ["reddit.com", "redditez.com"],
  ["tumblr.com", "tpmblr.com"],
  ["tiktok.com", "tnktok.com"],
]);

/**
 * Builds replacement text for supported social media links.
 *
 * @param content The original Discord message, including any Markdown.
 * @returns The text with supported hostnames rewritten. Paths, queries, fragments,
 * and Discord formatting are copied verbatim. If no hosts match, returns the
 * original text so callers can skip the webhook request.
 */
export function rewriteLinks(content: string): string {
  return content.replace(/\bhttps?:\/\/[^\s<>`|"'[\]]+/gi, (candidate: string) => {
    // Match the hostname separately so closing Markdown and sentence
    // punctuation stay outside the part we replace. Keep trailing dots too.
    const authority = /^(https?:\/\/)([a-z0-9.-]+)(?=$|[/?#]|[),;!*_~]+$)/i.exec(candidate);
    if (!authority) return candidate;

    const [, scheme, host] = authority;
    const [authorityText] = candidate.slice(scheme.length).split(/[/?#]/, 1);
    // An apparent match in userinfo is not the actual host. Browsers may also
    // interpret backslashes as URL separators.
    if (/[@\\]/.test(authorityText)) {
      return candidate;
    }

    const hostname = host.toLowerCase().replace(/\.+$/, "");
    for (const [source, destination] of domains) {
      if (hostname !== source && !hostname.endsWith(`.${source}`)) continue;

      // Instagram and TikTok preserve share-link subdomains, and Tumblr
      // uses subdomains for blog names. The other services use a canonical host.
      const suffix = candidate.slice(scheme.length + hostname.length);
      if (source !== "instagram.com" && source !== "tiktok.com" && source !== "tumblr.com") {
        return scheme + destination + suffix;
      }

      const subdomain = host.slice(0, hostname.length - source.length);
      return scheme + subdomain + destination + suffix;
    }
    return candidate;
  });
}

/**
 * Selects the error fields safe to pass to the logger. Discord errors can
 * include request URLs with webhook tokens and payloads with message text.
 *
 * @param error The value thrown while managing the webhook or message.
 * @returns The error name and any scalar Discord code or HTTP status.
 */
function describeError(error: unknown): {
  name: string;
  code?: string | number;
  status?: number;
} {
  if (!(error instanceof Error)) return { name: "UnknownError" };

  const details: { name: string; code?: string | number; status?: number } = {
    name: error.name,
  };
  if ("code" in error && (typeof error.code === "number" || typeof error.code === "string")) {
    details.code = error.code;
  }
  if ("status" in error && typeof error.status === "number") details.status = error.status;
  return details;
}

/**
 * Replaces an ordinary guild message containing a supported social link.
 * The webhook uses the sender's server display name and avatar. Discord stores
 * the webhook on the parent channel for threads, but the repost goes to the
 * original thread. The webhook username includes a Tingle attribution, and the
 * webhook's default avatar is synchronized with Tingle's user avatar.
 *
 * A failed send leaves the original intact. If Discord accepts the repost but
 * deleting the original fails, attempt to remove the repost to avoid a
 * duplicate. Log Discord failures with message IDs and the failed operation.
 *
 * @param message The newly created guild message from the message-create handler.
 */
export async function replaceSocialLinks(message: Message<true>): Promise<void> {
  // Skip messages that would lose reply context or non-text content in a
  // repost. Ignore bot and webhook messages to avoid triggering on reposts.
  if (
    message.author.bot ||
    message.webhookId ||
    message.type !== MessageType.Default ||
    message.reference ||
    message.attachments.size ||
    message.stickers.size ||
    message.poll ||
    message.flags.has("IsVoiceMessage")
  ) {
    return;
  }

  const content = rewriteLinks(message.content);
  if (content === message.content) return;

  const context = {
    guildId: message.guildId,
    channelId: message.channelId,
    messageId: message.id,
  };
  let operation = "check permissions";

  try {
    const channel = message.channel;
    let threadId: string | undefined;
    let webhookChannel: GuildBasedChannel | null = channel;
    if (channel.isThread()) {
      // Manage the webhook on the parent but pass the thread ID when sending.
      threadId = channel.id;
      webhookChannel = channel.parent;
    }
    const bot = message.guild.members.me;
    if (
      !bot ||
      !webhookChannel ||
      !("fetchWebhooks" in webhookChannel) ||
      !webhookChannel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageWebhooks) ||
      !message.deletable
    ) {
      logger.warn("Skipping link replacement because the channel or permissions are unavailable", {
        ...context,
        operation,
      });
      return;
    }

    operation = "find or create webhook";
    // Share concurrent lookups so a burst of posts cannot create duplicate webhooks.
    const parent = webhookChannel;
    let lookup = webhookLookups.get(parent.id);
    if (!lookup) {
      lookup = (async () => {
        const webhooks = await parent.fetchWebhooks();
        // Ownership and a token let us send through this webhook and roll back
        // the repost if deleting the original fails.
        let webhook = webhooks.find(
          (hook) => hook.owner?.id === bot.id && hook.name === webhookName && !!hook.token,
        );

        const botAvatar = bot.user.displayAvatarURL({ extension: "png" });
        if (!webhook) {
          webhook = await parent.createWebhook({ name: webhookName });
        }

        // Discord stores a separate image for each webhook. Update existing
        // webhooks too, and retry on a later message if synchronization fails.
        if (webhookAvatars.get(webhook.id) !== botAvatar) {
          try {
            webhook = await webhook.edit({ avatar: botAvatar });
            webhookAvatars.set(webhook.id, botAvatar);
            logger.debug("Updated webhook default avatar", {
              ...context,
              webhookId: webhook.id,
            });
          } catch (error) {
            logger.warn("Could not update webhook default avatar", {
              ...context,
              webhookId: webhook.id,
              error: describeError(error),
            });
          }
        }

        return webhook;
      })().finally(() => webhookLookups.delete(parent.id));
      webhookLookups.set(parent.id, lookup);
    }
    const webhook = await lookup;

    operation = "send repost";
    // Request a static PNG for Discord's webhook avatar override. A member's
    // server avatar takes precedence, then discord.js falls back to their user
    // avatar or their default avatar.
    const avatarOptions = { extension: "png" as const };
    const avatarURL =
      message.member?.displayAvatarURL(avatarOptions) ??
      message.author.displayAvatarURL(avatarOptions);
    // Leave room for the attribution without cutting a surrogate pair in half.
    const displayName = message.member?.displayName ?? message.author.displayName;
    const nameLimit = maxWebhookUsernameLength - usernameCredit.length;
    let truncatedName = "";
    for (const character of displayName) {
      if (truncatedName.length + character.length > nameLimit) break;
      truncatedName += character;
    }

    const repost = await webhook.send({
      content,
      threadId,
      username: truncatedName + usernameCredit,
      avatarURL,
      // The original already handled notifications. Suppress them on the copy.
      allowedMentions: { parse: [] },
    });
    const repostContext = { ...context, repostId: repost.id };

    // Delete only after Discord confirms the repost. Roll it back if the original stays.
    try {
      await message.delete();
    } catch (error) {
      // Discord's Unknown Message response means the original is already gone.
      const details = describeError(error);
      if (details.code !== unknownMessageCode) {
        logger.warn("Could not delete original after reposting", {
          ...repostContext,
          operation: "delete original",
          error: details,
        });
        try {
          await webhook.deleteMessage(repost.id, threadId);
          logger.debug("Removed repost after original deletion failed", repostContext);
        } catch (cleanupError) {
          logger.error("Could not remove repost after original deletion failed", {
            ...repostContext,
            operation: "delete repost",
            error: describeError(cleanupError),
          });
        }
        return;
      }
    }

    logger.debug("Replaced message with rewritten links", repostContext);
  } catch (error) {
    logger.error("Could not replace social links", {
      ...context,
      operation,
      error: describeError(error),
    });
  }
}
