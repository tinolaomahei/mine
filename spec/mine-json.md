# mine.json

Version 1 · Draft · JSON Schema: <https://mine.computer/schema/v1/mine.json>

The way you work belongs to you, not to whichever product you happen to set up. mine.json is a small, public file that says how you work: the screens you look at, the widgets on them, how they look, and the tools you pull from and what each one syncs. You keep it, you publish it, and any app that reads it can set itself up your way.

It works for teams too. A team keeps one in its repo, the standard setup every developer and their agent starts from: the same tools connected, the same views of the work, on day one.

This document is the format. mine (<https://mine.computer>) is the first app to read and write it.

## Rules every file keeps

1. **No secrets, ever.** No tokens, API keys, passwords, cookies, client secrets, or anything the person typed in. A credential is described as a *field* the person fills in when they connect, and headers refer to it as `{{key}}`. Writers check for tokens before they save a file and refuse to write one that has any.
2. **No one's data.** The file describes where data comes from, never the data itself. The only exception is a widget's `mock.json`, which is made-up sample data.
3. **Portable paths.** A program's folder or argument in the person's home folder is written as `~` (`~/code/app`, `--dir=~/notes`), so the file doesn't carry their username.
4. **Nothing runs on arrival.** A reader must not run a widget or a sync from a file until the person has seen it and said yes. A connection always starts at its checklist, signed out.

## Publishing one

- Serve it as `application/json` over **https**.
- Put a personal one at `https://<your-site>/mine.json`. If that path is taken, use `https://<your-site>/.well-known/mine.json`.
- A reader given just a site (`example.com`) tries `/mine.json`, then `/.well-known/mine.json`.
- A team can keep theirs in a repo. A reader given a GitHub file page (`github.com/<owner>/<repo>/blob/<branch>/mine.json`) reads the raw file behind it.
- On disk, name it `mine.json` or `<name>.mine.json`.
- Keep it under 30 MB. Most are a few hundred KB, mostly widget files.

## Readers and writers

- **Writers** include `"$schema": "https://mine.computer/schema/v1/mine.json"`, and never include secrets (see the rules above).
- **Readers** ignore fields they don't know, skip any part they can't use and say so, and bring the rest in. A reader that only understands connections, say an agent setting up a dev machine, can use just those.
- `version` changes only for changes that break old readers. New optional fields come in without a version change.

## The file

```json
{
  "$schema": "https://mine.computer/schema/v1/mine.json",
  "mine": "collection",
  "version": 1,
  "name": "How I work",
  "description": "My morning screen, my team's Jira and GitHub, and my theme.",
  "exportedAt": "2026-11-30T09:00:00.000Z",
  "screens": [],
  "widgets": [],
  "themes": [],
  "connections": [],
  "native": { "widgets": [], "themes": [] }
}
```

| Field | Required | What it is |
| --- | --- | --- |
| `mine` | yes | Always `"collection"`. It says what kind of file this is. |
| `version` | yes | `1`. |
| `name` | yes | What the person calls it, up to 60 characters. |
| `description` | no | What it's for, in a sentence or two. |
| `exportedAt` | no | When it was written, as an ISO date. |
| `screens` | no | Pages of widgets. |
| `widgets` | no | The person's own widgets, with every file. |
| `themes` | no | Their themes. |
| `connections` | no | The tools they connect to, and what each one syncs. |
| `native` | no | Widgets and themes the app ships itself, named by id (they end in `.native`). Only the name travels. A reader without them skips them. |

### Screens

A screen is a page of widgets on a grid 12 columns wide, with rows 72px tall.

```json
{
  "name": "Mornings",
  "theme": "dusk",
  "items": [
    { "widget": "work.native", "x": 0, "y": 0, "w": 6, "h": 5 },
    { "widget": "standup-notes", "x": 6, "y": 0, "w": 6, "h": 5, "props": { "team": "Payments" } }
  ]
}
```

`widget` is a widget's `name` in this file, or a native widget's id. `theme` is a theme's `id` in this file, or a native theme's id. `props` are settings for that placement, and never secrets.

### Widgets

A widget is an HTML card that runs sandboxed and **offline**: no network, no remote fonts or images. It reads and writes only the data collections it declares.

```json
{
  "name": "standup-notes",
  "files": [
    { "path": "widget.json", "text": "{ \"title\": \"Standup notes\", \"description\": \"…\", \"examples\": [\"show standup notes\"], \"data\": [\"standup\"], \"size\": { \"w\": 6, \"h\": 5 } }" },
    { "path": "index.html", "text": "<!doctype html>…" },
    { "path": "mock.json", "text": "{ \"props\": {}, \"data\": { \"standup\": [] } }" },
    { "path": "icon.png", "base64": "iVBORw0KGgo…" }
  ]
}
```

- `name`: lowercase letters, digits and dashes.
- `files`: from 2 to 60 files, 5 MB in all. Text files go in as `text`, anything else as `base64`. Paths use `/` and never `..`.
- `widget.json` and `index.html` are required. Always include `mock.json`, the sample data a preview runs on.
- `widget.json` has `title`, `description`, `examples` (ways someone might ask for it), `data` (every collection it uses), `size` and `minSize` in grid cells.
- A widget that is an [MCP App](https://modelcontextprotocol.io/extensions/apps) also has `app`: `{ "server": "https://…/mcp", "tool": "create_view", "args": {}, "resource": "ui://…", "connection": "…", "sites": { "resource": ["https://esm.sh"], "connect": ["https://esm.sh"] } }`. `server` is the MCP server the app comes from, `tool` the tool whose result it shows, called with `args`, and `resource` the `ui://` page in `index.html`. `connection` names the connection it was made from on the exporting computer; an importer uses whichever of its own connections reaches `server` instead. `sites` holds the https origins the page declared it needs: `resource` for scripts, styles, fonts and images, `connect` for fetch. A host lets the page reach those and no others, and shows them to the person before they approve it. Its `mock.json` holds `toolResult`, a made-up result of the tool for previews, instead of `data`.

### Themes

```json
{
  "id": "dusk",
  "name": "Dusk",
  "description": "Warm paper by day, ink-blue by night.",
  "theme": {
    "light": { "background": "oklch(97% 0.01 80)", "text": "oklch(22% 0.02 260)", "accent": "oklch(62% 0.15 40)" },
    "dark": { "background": "oklch(18% 0.01 260)", "text": "oklch(92% 0.01 80)", "accent": "oklch(72% 0.13 40)" },
    "fonts": { "body": "Newsreader Variable" },
    "radius": "0.75rem"
  }
}
```

Colours are set by role, separately for light and dark. Every part is optional, and anything left out keeps the app's default.

### Connections

A connection is a tool to connect to. It is either a **well-known service**, named by id, or **described in full** by its `way`.

A well-known service:

```json
{ "service": "github", "wayIndex": 0, "name": "GitHub", "sources": [] }
```

Described in full:

```json
{
  "name": "Acme Jira",
  "why": "The team's sprint board.",
  "way": {
    "kind": "api",
    "base": "{{site}}/rest/api/3",
    "hosts": ["{{site}}"],
    "auth": "fields",
    "fields": [
      { "key": "site", "label": "Your Jira address", "url": true, "placeholder": "yourteam.atlassian.net" },
      { "key": "email", "label": "Your Atlassian email" },
      { "key": "token", "label": "API token", "secret": true, "help": "id.atlassian.com → Security → API tokens" }
    ],
    "headers": { "Authorization": "Basic {{base64:email:token}}" },
    "test": { "path": "/myself", "account": "emailAddress" }
  },
  "steps": [{ "kind": "link", "label": "Make an API token", "url": "https://id.atlassian.com/manage-profile/security/api-tokens" }],
  "opens": ["*.atlassian.net"],
  "sources": []
}
```

A `way` takes one of these shapes:

| `kind` | `auth` | Means |
| --- | --- | --- |
| `mcp` | `oauth` | The service's own remote MCP server (`url`, https). The person signs in through the browser. |
| `mcp` | `fields` | The same, with `fields` the person fills in and `headers` that use them. |
| `api` | `fields` | A web API read with GET requests from `base`. A credential goes **only** to `hosts`. |
| `api` | `oauth` | The same, signing in with `oauth.authorize`, `oauth.token`, `oauth.scopes` and a **public** `oauth.client` id. |
| `local` | `none` | Programs already signed in on the person's computer, such as `gh`, `az` or `glab`. |

An `api` way may also list `writes`: the verbs (`POST`, `PUT`, `PATCH`, `DELETE`) agents may use to change things through it, such as moving a Jira issue. The app asks the person before every such call, and "allow all" never covers one. Syncs only ever read. Without `writes`, the way only reads.

Templates: `{{key}}` is a field's value and `{{base64:a:b}}` is `a:b` in base64, for Basic auth. A header value is a template, never a literal token.

`steps` are extra things the person does to connect: `link` (somewhere to go), `confirm` (a box to tick) or `note`. The app adds sign-in, the fields and a test of its own.

### Sources (syncs)

Each connection lists what it keeps in sync, and into which data collection.

```json
{
  "title": "My open issues",
  "what": "Jira issues assigned to me that aren't done.",
  "call": { "path": "/search/jql", "query": { "jql": "assignee = currentUser() AND statusCategory != Done", "fields": "summary,status,priority,duedate" } },
  "every": 15,
  "into": "work",
  "pick": {
    "items": "issues",
    "id": "key",
    "fields": { "title": "fields.summary", "key": "key", "status": "fields.status.name", "url": "{{@site}}/browse/{{key}}", "service": "=Jira" }
  }
}
```

`call` takes one of three shapes, depending on the way:

- MCP: `{ "tool": "search_issues", "args": { … } }`
- Web API: `{ "path": "/issues", "query": { … }, "format": "json" | "ics" }`. Queries may use `{{$now}}`, `{{$today}}`, `{{$in:7d}}` and `{{$ago:1d}}`.
- Local program: `{ "command": "gh", "args": ["pr", "list", "--json", "title,url"], "cwd": "~/code/app", "format": "json" | "jsonl" | "lines" }`. This is always an argument list, never a shell string.

`every` is the number of minutes between syncs, from 5 to 1440. `into` names the data collection, in lowercase letters, digits, `-` and `_`.

`pick` turns the answer into documents: `items` is the path to the list, `id` the path to each item's id, and `fields` maps each document field to a path (`fields.status.name`), a template (`{{@site}}/browse/{{key}}`, where `{{@key}}` reads a connection field) or a fixed value (`=Jira`). `files`, optional, lists document fields that hold the public https address of a picture, video or sound: the app downloads each one, keeps it with the collection, and the field becomes its `/_files/<collection>/<name>` path.

#### Standard collections

Fill these and any app's built-in views can show the data, whatever tool it came from:

| Collection | Each document |
| --- | --- |
| `work` | `title`, `key`, `status`, `statusGroup` (`todo`, `doing` or `done`), `project`, `due`, `priority`, `url`, `service`, `changed` |
| `agenda` | `title`, `start`, `end`, `allDay`, `where`, `url`, `service` |
| `messages` | `sender`, `subject`, `preview`, `at`, `unread`, `channel`, `url`, `service` |

Dates are ISO.

## Safety, for anyone building a reader

A mine.json is something a stranger can hand you. Treat it that way.

- Show every sync's call before it runs, and a local program's full command line, and run nothing until the person approves it. Ask again if it changes.
- Run widgets sandboxed and offline, with only the data collections they declare.
- Before the person types a credential into a connection described in full, show them which hosts it will go to. A file can call itself "Jira" and point somewhere else.
- Never sign anyone in on import. Reuse a connection that's already signed in only when the person chooses it.
- Fetch only over https, cap the size, and stop on a redirect to anything else.
