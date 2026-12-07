# Tingle

Tingle is a Discord bot that can answer prefixed `.ask` commands using the bot
operator's ChatGPT plan through Sign in with ChatGPT.

## Setup

1. Copy `.env.example` to `.env` and set `DISCORD_TOKEN`.
2. Run `npm install` and `npm start`.
3. On first launch, open the sign-in URL printed in the terminal and authorize
   Tingle. Credentials are stored outside the project under
   `tingle/chatgpt.json` in the system temporary directory by default, with
   owner-only file permissions. Set `AWSTA_OPENAI_CREDS_FILE` to use a different
   path or reuse an existing credential file.

Set `CHATGPT_MODEL` to choose a model available to the signed-in account.

Tingle also rewrites links from X/Twitter, Instagram, TikTok, Bluesky, Pixiv,
Reddit, and Tumblr for enhanced embeds. It reposts ordinary link messages through a webhook using the sender’s
server display name and avatar, then deletes the original.

## Discord permissions

- Send Messages
- Manage Messages
- Manage Webhooks
- Embed Links
- Attach Files
- Add Reactions
- Bypass Slowmode

Calculated permission integer field: `4503600164300864`, invite URL:
`https://discord.com/oauth2/authorize?client_id=1566608581418295348&permissions=4503600164300864&integration_type=0&scope=bot`
