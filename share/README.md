<p align="center">
  <img src="assets/banner.png" alt="mine share: a copy of one of your mine screens at a link anyone can open, and nobody can change" width="100%" />
</p>

# mine share

A screen in mine is yours: your widgets, arranged your way, showing your data. Sometimes someone else should see it too, like a team looking at the same numbers or a client checking on a project, and they shouldn't have to install anything to do it.

A share is a small Cloudflare Worker you deploy to your own account. mine pushes a copy of a screen to it, and the share shows that copy at a link. The copy is frozen. It's the widgets' own pages and the data they showed when you pushed, and nothing that could fetch more. There are no connections, tokens or commands in it. To update it, you push again.

It's a separate Worker from the [vault](../vault) on purpose. The vault never gives anything out, and a share exists to give things out. Keeping them apart means a shared widget's code never runs near your secrets.

## Deploy it

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tinolaomahei/mine/tree/main/share)

The button copies this folder into a repo of your own and deploys it to your Cloudflare account. Its database and its file storage are made for you, so you don't need to set anything up first. The free plan is plenty.

When it asks for values:

- **`SHARE_NAME`**: what mine calls the share, like *Tino's shares*.
- **`SHARE_KEY`**: leave it as it is. The share's first page makes you a key and shows you where to paste it.
- **`VIEW_HOST`**: leave it empty. See [A second domain](#a-second-domain) if you'd like one.

## Make it yours

1. **Set the key.** Open the share's address (something like `mine-share.you.workers.dev`). It shows a new key. In Cloudflare, under **Workers & Pages**, open the Worker and go to **Settings → Variables and Secrets**. Set `SHARE_KEY` to the key as a secret, and deploy. The key only proves you deployed the share when you make your passkey, so nobody who finds the address first can claim it.
2. **Make a passkey.** Reload the page, paste the key, and make a passkey. From then on, only that passkey can sign in.
3. **Pair mine.** In mine's Settings, enter the share's address and click **Pair**. The share shows six letters. Check they match the ones in mine, then approve.

From then on, mine can share a screen when you click to share it. It shows you what's going up first: the widgets, how many documents each collection has, and the files with their sizes.

## What it promises

- **Only what you pushed.** A share holds files and JSON that mine uploaded. It can't reach your computer, your connections or your vault, and nothing it serves can either.
- **Read only.** Anyone with the link can look. Nobody can change anything. A widget that tries to save gets "This is a shared copy, so it can't change."
- **Widgets stay sandboxed.** Each widget runs in its own sandboxed frame on an origin of its own, with no network beyond the share's own files.
- **A link is the key.** Links are random and too long to guess. Turn one off and it stops working straight away. Give a screen a new link and the old one dies.
- **You can go back.** Every push is kept as a version, and the share's page can show an earlier one at the same link.

The full protocol is in [`spec/mine-share.md`](../spec/mine-share.md), so you can run a different share service if you'd rather. This one is a starting point, not a requirement.

## A second domain

Out of the box, the share runs everything on one address. Shared widgets are kept apart from its own pages by the browser's sandbox: each widget's page is served with `Content-Security-Policy: sandbox allow-scripts`, which gives it an origin of its own that can't read the share's pages or your cookies.

If you add a second domain to the Worker (under **Settings → Domains & Routes**), set `VIEW_HOST` to it, like `view.example.com`. Widgets then run there, on a different host from your sign-in, and that host serves nothing but widgets.

## Running it locally

```
cd share
npm install
cp .dev.vars.example .dev.vars
npm run dev
```

Then open http://localhost:8787. `npm test` runs the tests, and `npm run typecheck` checks the types.

## What's in here

| Path | What it is |
| --- | --- |
| `src/index.ts` | The routes |
| `src/owner.ts`, `src/pair.ts`, `src/key.ts` | Passkey sign-in, pairing computers, and the key that makes the first passkey |
| `src/blobs.ts`, `src/manifest.ts`, `src/screens.ts` | Files stored under their hash, the manifest that names a screen's files, and the links that point at them |
| `src/view.ts`, `src/frames.ts`, `src/bridge.ts` | The screen at `/s/<id>`, each widget's sandboxed page at `/w/`, and the read-only `window.mine` between them |
| `src/theme.ts`, `src/look.ts` | The screen's theme as CSS, and the grid it's laid out on |
| `src/ui.ts`, `src/pages.ts` | The owner's pages, in mine's own look |
| `src/db.ts`, `migrations/` | The index's tables, made on first use |
| `public/fonts/` | mine's fonts, under the SIL Open Font License |
| `art/` | The banner above. `sh art/render.sh` redraws it into `assets/` |
