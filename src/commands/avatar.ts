import { DiscordAPIError, EmbedBuilder, RESTJSONErrorCodes } from "discord.js";
import * as z from "zod";
import createLogger from "../lib/logger.ts";
import { command } from "./_command.ts";

const logger = createLogger("Avatar");

/**
 * Shows a Discord user's avatar. A target can be a user mention or ID; when
 * omitted, the sender is used. The nullable target also lets the natural
 * language dispatcher request the sender's avatar without inventing an ID.
 */
export default command({
  name: "avatar",
  aliases: [],
  description: "Mostra o avatar de um usuário por menção ou ID, ou o seu próprio avatar",
  argsSchema: z.object({
    target: z.string().nullable().describe("Menção ou ID do usuário, ou null para o autor"),
  }),
  parsePositionalArgs: (positionalArgs) => ({ target: positionalArgs[0] ?? null }),
  execute: async (tingle, args, message) => {
    let user = message.author;

    // Natural-language messages use cleanContent, so the model may see a name
    // instead of a raw mention. Discord's mention collection retains the ID.
    const mentionedUsers = message.mentions.users.filter(
      (mentioned) => mentioned.id !== tingle.client.user?.id,
    );
    const target = args.target?.trim();
    const mentionMatch = target?.match(/^<@!?(\d+)>$/);
    let targetId = mentionMatch?.[1];
    if (target && /^\d+$/.test(target)) targetId = target;
    if (!targetId && mentionedUsers.size === 1) targetId = mentionedUsers.first()!.id;

    if (targetId) {
      try {
        user = await tingle.client.users.fetch(targetId);
      } catch (error) {
        if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownUser) {
          logger.warn("Avatar target not found", { userId: targetId, messageId: message.id });
          await message.reply("Não encontrei esse usuário.");
          return;
        }
        throw error;
      }
    } else if (target) {
      await message.reply("Informe uma menção ou um ID de usuário válido.");
      return;
    }

    // displayAvatarURL also provides Discord's default avatar for users who
    // have not uploaded a custom one.
    const avatarURL = user.displayAvatarURL({ size: 1024, extension: "png" });
    logger.debug("Sending user avatar", { userId: user.id, messageId: message.id });
    const embed = new EmbedBuilder().setTitle(`Avatar de ${user.displayName}`).setImage(avatarURL);
    await message.reply({ embeds: [embed] });
  },
});
