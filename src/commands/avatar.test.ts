import assert from "node:assert/strict";
import { test } from "node:test";
import { Collection, type Message, type User } from "discord.js";
import type Tingle from "../tingle.ts";
import type { Personality } from "../personality.ts";
import avatar from "./avatar.ts";

/** Builds a Discord user whose avatar can be checked in the command's response. */
function makeUser(id: string): User {
  return {
    id,
    displayName: `User ${id}`,
    displayAvatarURL: () => `https://example.com/${id}.png`,
  } as User;
}

test("shows the sender's avatar when no target is supplied", async () => {
  const author = makeUser("111111111111111111");
  let image: string | undefined;
  const message = {
    author,
    mentions: { users: new Collection() },
    reply: async (reply: { embeds: { data: { image?: { url: string } } }[] }) => {
      image = reply.embeds[0].data.image?.url;
    },
  } as unknown as Message;
  const tingle = { client: { user: { id: "bot" } } } as unknown as Tingle;

  await avatar.execute(tingle, avatar.parsePositionalArgs([]), message, {} as Personality);
  assert.equal(image, "https://example.com/111111111111111111.png");
});

test("resolves a mentioned user and an uncached ID", async () => {
  const author = makeUser("111111111111111111");
  const target = makeUser("222222222222222222");
  const fetched: string[] = [];
  const tingle = {
    client: {
      user: { id: "bot" },
      users: {
        fetch: async (id: string) => {
          fetched.push(id);
          return target;
        },
      },
    },
  } as unknown as Tingle;
  const message = {
    author,
    mentions: { users: new Collection([[target.id, target]]) },
    reply: async (reply: { embeds: { data: { image?: { url: string } } }[] }) => {
      assert.equal(reply.embeds[0].data.image?.url, `https://example.com/${target.id}.png`);
    },
  } as unknown as Message;

  await avatar.execute(
    tingle,
    avatar.parsePositionalArgs([`<@${target.id}>`]),
    message,
    {} as Personality,
  );
  await avatar.execute(tingle, { target: target.id }, message, {} as Personality);
  await avatar.execute(tingle, { target: null }, message, {} as Personality);
  assert.deepEqual(fetched, [target.id, target.id, target.id]);
});
