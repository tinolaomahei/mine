# mine share

Version 1 · Draft

A screen in mine is yours: your widgets, arranged your way, showing your data. Sometimes you want someone else to see it, a team looking at the same numbers or a client looking at a project, without them installing anything.

A mine share is a small web service you run, or someone runs for you, that holds copies of your screens and shows each one at a link. A shared screen is frozen: it's the state the screen was in when you last pushed it, as files. The share holds nothing that could fetch more data. There are no connections, no sources, no tokens and no commands, only the widgets' own pages and the data they showed. To update it, you push again from mine.

This document is the protocol, so you can run any share service you like. mine ships one ready to deploy (`share/` in mine's repo), with its own Deploy to Cloudflare button. It's a separate service from the [vault](mine-vault.md) on purpose: the vault never gives anything out, and a share exists to give things out. Keeping them apart means widget code never runs anywhere near your secrets.

## What a share promises

1. **Only what you pushed.** A share holds files and JSON that mine uploaded. It can't reach your computer, your connections or your vault, and nothing it serves can either.
2. **Read only.** Someone viewing a share can look but can't change anything. Every widget runs against its frozen data, and writing to that data goes nowhere.
3. **Widgets stay sandboxed.** Each widget runs in its own sandboxed iframe on an origin apart from the share's own pages (an opaque one the browser makes, or a second host if the share has one), with a content security policy that lets it load only its own files and the share's files.
4. **A link is the key.** A share's id is random and long enough that it can't be guessed. The owner can turn a link off at any time, and it stops working straight away. They can also give a screen a new link, and the old one dies.
5. **Pushing is the person's click.** Only a paired computer can push, and in mine only the person's click starts a push, or turns on a shared screen's own updates. An agent may stop sharing a screen, or stop its updates, but never start either.

## How it's stored

There are two kinds of storage. Files go in an object store, and a small index goes in a database. In the reference share these are Cloudflare R2 and D1.

### Files: content-addressed

Every file is stored under the SHA-256 of its bytes, as `blobs/<hex>`. Every file means:

- each file of a widget (`index.html`, its scripts, styles and anything else in its folder, except `mock.json`)
- each widget's data: one JSON file per collection the widget declares, holding that collection's documents as mine keeps them, `{ "docs": { "<id>": { … } } }` (a plain list of documents works too)
- each picture, video and sound file a widget's data points to (`/_files/<collection>/<name>`)
- the theme, as JSON
- the manifest (below)

A file's address never changes what it holds, so it's stored once, however many screens or pushes use it, and served with a year-long cache. Pushing a screen where one widget's data changed uploads one small JSON file and a new manifest, nothing else.

### The manifest

A manifest describes one version of one screen. It's JSON, stored as a blob like everything else:

```json
{
  "mineShare": 1,
  "name": "Mine Development",
  "pushedAt": 1765065600000,
  "theme": "9f2c…",
  "items": [
    { "id": "a1", "widget": "mine-dev-overview", "x": 0, "y": 0, "w": 6, "h": 4, "props": {} }
  ],
  "widgets": {
    "mine-dev-overview": {
      "title": "mine at a glance",
      "files": { "index.html": "3b1e…", "chart.js": "77ad…" },
      "data": { "posthog-events": "c0de…", "mine-github": "a4f1…" }
    }
  },
  "files": {
    "/_files/mine-github/banner.png": { "blob": "e5a9…", "type": "image/png", "bytes": 48213 }
  }
}
```

- `items` is the screen's layout, exactly as mine keeps it (`ScreenItem` in `desktop/src/shared/widgets.ts`).
- `widgets` names each widget's files and data by hash. A widget used twice on a screen is listed once. Its keys are the ids `items` use (`<name>.native` for mine's own). A widget that can't be shared (below) is listed as `{ "title": "…", "placeholder": true }` with no files, and shows as a card with its title.
- `files` maps each `/_files/…` path the data points to onto its blob, so widgets and their data are uploaded unchanged and need no rewriting. Each has a `type` that's a picture, video or sound type; nothing else is served from there.
- The theme is the light and dark palettes, fonts and radius the screen showed with: `{ "light": { "<token>": "<colour>" }, "dark": { … }, "fonts": { "display", "ui", "body", "mono" }, "radius": "…" }`, with mine's token names (`desktop/src/shared/theme.ts`, plus `solid-icon`). The viewer's browser picks light or dark. Widgets are offline, so only mine's own fonts, which the share serves, load; other faces fall back to the ones listed after them.

The share checks a manifest's shape before a link points at it: hashes are lowercase SHA-256, file names are plain relative paths with no `..`, and collection and widget names follow mine's rules.

### The index

The database holds one small row per shared screen, plus the computers paired with the share:

| Table | Columns |
| --- | --- |
| `shares` | `id` (the link's random id, 24 base64url characters), `screen` (mine's screen id), `name`, `manifest` (the current manifest's hash), `pushedAt`, `created`, `revokedAt`, `device` |
| `versions` | `id`, `share`, `manifest`, `pushedAt`, one row per push, so a share can go back |
| `devices` | as in the vault: paired computers and their token hashes |

No row holds a file or a widget's data, so the database's size limits never matter.

## Pairing

Pairing works exactly as it does with a vault (see [Pairing](mine-vault.md#pairing)). The difference is the discovery document at `GET /.well-known/mine-share`:

```json
{ "mineShare": 1, "name": "Tino's shares", "pair": "/pair", "view": "https://view.example.com" }
```

`view` is where widgets run: the share's own origin, or its view host if it has one (see [Where widgets run](#where-widgets-run)).

The owner signs in to the share's own pages with a passkey. Making the first one needs the share's key (`SHARE_KEY`, a Worker secret only the person who deployed it has), so nobody who finds a fresh share first can claim it. There they see every shared screen, its versions and its paired computers. They can turn a link off, give a screen a new link, go back to an earlier version at the same link (until mine pushes again), and remove a computer. Pointing mine at a share, and forgetting it, are the person's click in Settings, never a command or an agent's tool.

## Pushing a screen

Every request carries the paired computer's `Authorization: Bearer <token>`.

1. **Build.** mine gathers the screen: its layout, the theme, each widget's files, the documents of each collection a widget declares, and every `/_files/…` file those documents point to. It hashes each one, then builds the manifest last.
2. **Check.** mine runs the same leak check it uses for exports (`desktop/src/main/leaks.ts`) over every widget file, every collection's JSON and the items' settings, and shows the person what's going up in a card: the widgets (and which become placeholders, and why), the collections with how many documents each, the files with their sizes, and the total. Something that looks like a token stops the push until it's out of the screen; a mention of their home folder is a note on the card. Nothing is uploaded until they click Share on the card. The documents are the ones the screen shows: a sync whose connection isn't on that screen is left out, as it is on the screen itself.
3. **Ask what's missing.** `POST /blobs/missing` with `{ "hashes": ["…", "…"] }` answers `{ "missing": ["…"] }`.
4. **Upload.** `PUT /blobs/<hex>` with the bytes and a `content-type` for each missing one. The share hashes what arrives and refuses anything whose hash doesn't match with `400`. A share may set a size limit per file and answers `413` over it (the reference share's is 25 MB, `MAX_FILE_MB`). Uploads are idempotent: one already there answers `200` without being read.
5. **Publish.** `PUT /screens/<screen id>` with `{ "name": "…", "manifest": "<hex>" }`. The share checks that the manifest and every blob it names are present, refusing with `409` and the missing list if not. It then points the share at the new manifest in one step, so a viewer sees either the old version or the new one, never a mix. The answer is `{ "share": "<id>", "url": "https://…/s/<id>", "version": 3 }`. The first push of a screen makes its link.

`DELETE /screens/<screen id>` turns the link off; pushing the screen again later makes a new link. `POST /screens/<screen id>/relink` gives the screen a new id with its versions, turns the old one off, and answers like a push. Both are `404` for a screen this computer hasn't shared. `GET /screens` lists what this computer has shared, newest link per screen: `{ "screens": [{ "screen", "share", "url", "name", "pushedAt", "on", "version" }] }`, where `on` is false once the link is off, from mine or from the share's own page.

Errors are JSON, `{ "error": "…" }`, with a `share-error: 1` header. A computer that isn't paired, or was removed, gets `401`.

### In mine

mine's side lives in `desktop/src/main/share.ts` (pairing, pushing, links) and `desktop/src/main/share-snapshot.ts` (building and checking a screen). The paired share's device token stays in mine's main process, encrypted like every other secret; the window and agents only ever see the share's name and address and the list from `GET /screens`.

- **Pairing and forgetting** a share are only the person's click in Settings, Sharing. Never a command, an MCP tool or the pipe.
- **Sharing a screen** is the dock's Share button, the Sharing card in the screen's own settings, or the `share-screen` command. Each one builds the screen and shows the card; only the Share button on the card uploads. `share-screen` refuses agents.
- **Keeping a shared screen up to date** is the person's choice in the screen's settings (every 15 minutes, hour, 6 hours or day), or `auto-update-shared-screen`, which refuses agents unless it's turning updates off. While mine is open it builds the screen when it's due and pushes only if something changed, to the link the screen already has; it never makes a link. Each update runs the same leak check, and anything that would stop a push skips that update and shows why in the screen's settings. Turning the link off, from mine or the share's own page, ends it.
- **`stop-sharing-screen`**, **`new-share-link`** and **`copy-share-link`** work for agents too, because each only takes something away or copies a link that already exists. A new link is copied straight away.
- A widget that isn't approved, or that mine can't read, is a placeholder too, like an MCP App widget or one that plays from folders.

## Viewing a screen

`GET /s/<id>` serves the screen. The page lays out the manifest's items on the same grid mine uses (12 columns, 72px rows, 12px gaps), in the screen's theme. The viewer's browser picks light or dark with `prefers-color-scheme`. On a narrow screen the cards stack, each as tall as it is in mine. A link that's off, or never was, is the same `404`.

### Where widgets run

The Deploy button gives a share one host (`<name>.<you>.workers.dev`), so by default widgets run on the share's own host, kept apart by the browser's sandbox:

- Each widget is an iframe at `/w/<id>/<widget>/` with `sandbox="allow-scripts"`, and every response under `/w/` carries `Content-Security-Policy: sandbox allow-scripts` as well. Either way the browser gives the widget's page an opaque origin of its own: it can't read the share's pages, its storage or its cookies, even on the same host.
- The same policy is strict: `default-src 'none'`, scripts and styles from itself (inline allowed, as in mine), images, media and fonts from itself plus `data:` and `blob:`, `connect-src 'none'`, `form-action 'none'`, `base-uri 'none'`. No outside host appears anywhere in it, so a widget stays as offline as it is in mine.
- The owner's cookies are `HttpOnly`, `Secure` and `SameSite=Strict` (`__Host-` prefixed), so they're never sent with a widget's requests or readable from its page. Nothing under `/w/` sets a cookie.

Someone who adds a second domain to the Worker can set it as the share's `VIEW_HOST` (like `view.example.com`). Widgets then run there: the discovery document's `view` names it, the screen page frames `https://<VIEW_HOST>/w/…`, and that host serves only `/w/` (everything else is `404`), while the share's own host stops serving `/w/`. The sandbox header stays on.

### A widget's page

A widget's files come from the manifest, and `mock.json` is never served. Its HTML gets mine's base stylesheet (the theme's CSS variables, light and dark, and mine's own fonts from the share) and the bridge script first thing in its `<head>`. The bridge gives it a read-only `window.mine`, answered by the screen page over `postMessage` from the frozen data:

| In mine | In a share |
| --- | --- |
| `data.list`, `data.get` | Answer from the frozen collections the widget declares, with the same `where` filtering as mine (`desktop/src/main/data-store.ts`: each field's JSON must be equal). Any other collection fails. |
| `data.watch` | Calls its callback once, to draw, and never again. The stop function it returns works. |
| `data.put`, `patch`, `remove`, `file` | Fail with "This is a shared copy, so it can't change." |
| `run`, `ask` | Fail the same way |
| `open` | Opens https links in a new tab (subject to the browser's own popup rules), answering `true`; anything else answers `false` |
| `camera`, `microphone`, `folders` | Not there |
| `props`, `place`, `preview` | The item's props, `place: "share"` (also `<html data-place="share">`), and `preview: false` |

Documents are given to the widget unchanged except for one thing: a string starting with `/_files/` becomes `/w/<id>/<widget>/_files/…`, where the share serves it. Those paths are served from the manifest's `files` with ranges, so video seeks, and only to a widget that declares the file's collection. A path not in the manifest is `404`.

### Caching

Anything addressed by hash gets `Cache-Control: public, max-age=31536000, immutable`: each collection's data (`/s/<id>/data/<hex>`, and only hashes the link's current manifest names), and the theme's CSS (`?<hex>` of the theme). A widget's files and `/_files/…` are addressed by path, so they're served with `no-cache` and the blob's hash as their `ETag`, which makes a repeat visit a `304`.

## What isn't shared

- **Connections, sources, commands, conversations and jobs.** A share is pictures of data, not the machinery behind them.
- **Collections a widget doesn't declare.** Only the collections a widget on the screen declares go up.
- **MCP App widgets** (which reach the sites their page declares) and **widgets that play from folders on disk** show a placeholder in version 1, so a share never reaches outside itself and never carries a folder's contents by surprise.
- **Live updates.** A share changes when mine pushes: when the person clicks, or on the schedule they turned on for that screen. The share itself never fetches anything, and nothing updates while mine is closed.

## Not covered

- Who can see a link is up to whoever holds it. A share is as private as the link, and the owner can rotate it. Passworded or sign-in-only shares could come in a later version.
- Whatever the screen shows goes public with it. The check before each push is there so the person sees that before it happens.
