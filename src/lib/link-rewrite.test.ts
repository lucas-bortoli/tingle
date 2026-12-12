import assert from "node:assert/strict";
import { test } from "node:test";
import { Collection, MessageType, type Message } from "discord.js";
import { replaceSocialLinks, rewriteLinks } from "./link-rewrite.ts";

test("rewrites supported links while preserving Discord formatting and URL suffixes", () => {
  assert.equal(
    rewriteLinks(
      "**https://x.com/a/status/1?q=a#b** [post](https://mobile.twitter.com/a/status/2) <https://www.instagram.com/p/3> https://vm.tiktok.com/4.",
    ),
    "**https://vxtwitter.com/a/status/1?q=a#b** [post](https://vxtwitter.com/a/status/2) <https://www.oginstagram.com/p/3> https://vm.tnktok.com/4.",
  );
});

test("rewrites Bluesky, Pixiv, Reddit, and Tumblr links", () => {
  assert.equal(
    rewriteLinks(
      "https://bsky.app/profile/a/post/1 https://www.pixiv.net/artworks/2 https://www.reddit.com/r/a/comments/3 https://blog.tumblr.com/post/4",
    ),
    "https://bskx.app/profile/a/post/1 https://phixiv.net/artworks/2 https://redditez.com/r/a/comments/3 https://blog.tpmblr.com/post/4",
  );
});

test("leaves lookalikes and userinfo URLs unchanged", () => {
  const content = "https://notx.com/a https://x.com.example/a https://x.com,@example.com/a";
  assert.equal(rewriteLinks(content), content);
});

/** Simulates Discord's webhook and message operations for the replacement flow. */
function mockDiscord(failure?: "send" | "delete", displayName = "Server name") {
  const calls: string[] = [];
  const webhook = {
    id: "hook",
    owner: { id: "bot" },
    name: "Tingle Link Rewriter",
    token: "test",
    async edit(options: { avatar: string }) {
      calls.push("edit");
      assert.equal(options.avatar, "bot-avatar");
      return webhook;
    },
    async send(options: unknown) {
      calls.push("send");
      assert.deepEqual(options, {
        content: "https://vxtwitter.com/a/status/1",
        threadId: "thread",
        username:
          displayName === "Server name" ? "Server name (Tingle)" : `${"a".repeat(70)} (Tingle)`,
        avatarURL: "avatar",
        allowedMentions: { parse: [] },
      });
      if (failure === "send") throw new Error("send failed");
      return { id: "repost" };
    },
    async deleteMessage(id: string, threadId: string) {
      calls.push("rollback");
      assert.equal(id, "repost");
      assert.equal(threadId, "thread");
    },
  };
  const message = {
    author: { bot: false },
    member: {
      displayName,
      displayAvatarURL: (options: { extension: string }) => {
        assert.equal(options.extension, "png");
        return "avatar";
      },
    },
    type: MessageType.Default,
    attachments: new Collection(),
    stickers: new Collection(),
    flags: { has: () => false },
    content: "https://x.com/a/status/1",
    deletable: true,
    guild: {
      members: {
        me: { id: "bot", user: { displayAvatarURL: () => "bot-avatar" } },
      },
    },
    channel: {
      id: "thread",
      isThread: () => true,
      parent: {
        id: "parent",
        permissionsFor: () => ({ has: () => true }),
        fetchWebhooks: async () => new Collection([["hook", webhook]]),
      },
    },
    async delete() {
      calls.push("delete");
      if (failure === "delete") throw new Error("delete failed");
    },
  };
  return { message, calls };
}

test("uses the parent webhook to replace a thread message", async () => {
  const { message, calls } = mockDiscord();
  await replaceSocialLinks(message as unknown as Message<true>);
  assert.deepEqual(calls, ["edit", "send", "delete"]);
});

test("keeps the original after a failed send and rolls back after a failed delete", async () => {
  for (const failure of ["send", "delete"] as const) {
    const { message, calls } = mockDiscord(failure);
    await replaceSocialLinks(message as unknown as Message<true>);
    assert.deepEqual(calls, failure === "send" ? ["send"] : ["send", "delete", "rollback"]);
  }
});

test("skips attachments, replies, and messages the bot cannot delete", async () => {
  const { message, calls } = mockDiscord();
  await replaceSocialLinks({
    ...message,
    attachments: new Collection([["file", {}]]),
  } as unknown as Message<true>);
  await replaceSocialLinks({
    ...message,
    type: MessageType.Reply,
  } as unknown as Message<true>);
  await replaceSocialLinks({
    ...message,
    deletable: false,
  } as unknown as Message<true>);
  assert.deepEqual(calls, []);
});

test("truncates long display names while retaining the Tingle credit", async () => {
  const { message, calls } = mockDiscord(undefined, `${"a".repeat(70)}😀more`);

  await replaceSocialLinks(message as unknown as Message<true>);

  assert.deepEqual(calls, ["send", "delete"]);
});
