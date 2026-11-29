<p align="center">
  <img src="assets/readme-banner.png" alt="mine: the mine community on Discord" width="100%" />
</p>

# mine on Discord

Sets up the mine community server: roles, channels, forums, onboarding, AutoMod, the welcome and rules messages, custom emoji, the GitHub feeds and all the artwork. The whole layout lives in `server.mjs`. Change it there and run the script again; it updates what's already there instead of making duplicates.

## One-time: make a setup bot

1. Go to https://discord.com/developers/applications and click **New Application**. Call it `mine`.
2. On **Bot**, click **Reset Token** and copy the token. (While you're there you can set the bot's avatar to `assets/icon.png`.)
3. Copy `.env.example` to `.env` and paste the token after `DISCORD_TOKEN=`.
4. In Discord, turn on **User Settings → Advanced → Developer Mode**, then right-click the server icon, **Copy Server ID**, and paste it after `DISCORD_GUILD_ID=`.
5. On **OAuth2** in the developer portal, copy the **Client ID**, then open this link with it filled in and add the bot to the server:
   `https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot&permissions=8`
6. After the first run, open **Server Settings → Roles** and drag the roles into order: the bot's role, maintainer, moderator, contributor, release pings, event pings. Discord makes every new role level with the bot's, even though the list doesn't show it, and a bot can only move roles strictly below its own. Once you've dragged them, Discord renumbers them and later runs can keep them in order.

## Run it

From this folder (`community/discord`):

```
node --env-file=.env setup.mjs --github --prune
```

- `--github` points the mine repo's webhooks at #releases and #github, using your `gh` login.
- `--prune` deletes the channels Discord made by default that aren't in the layout. Leave it off to just list them.

When it's done you can kick the bot, or keep it for re-running the script later. The bot's role sits above the ones it made, so drag it below `maintainer` if you keep it.

## Artwork

`art/art.html` draws everything, `art/render.sh` renders it into `assets/` with Chrome. The fonts in `art/fonts/` are Familjen Grotesk, Newsreader and Martian Mono, each under the SIL Open Font License (the `-OFL.txt` files next to them).

| File | Where it goes |
| --- | --- |
| `icon.png` | Server icon and webhook avatars |
| `splash.png` | Invite background, once the server reaches boost level 1 |
| `banner.png` | Server banner, at boost level 2 |
| `welcome.png`, `rules.png` | Headers on the posts in #welcome and #rules |
| `help.png` | Spare header for a pinned post in #help |
| `readme-banner.png` | The banner at the top of this README |
| `emoji-mark.png`, `emoji-m.png` | `:mine:` and `:mine_m:` |
