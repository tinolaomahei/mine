// MCP tools for building new abilities into mine at runtime: commands (instant
// actions), widgets (interactive cards) and data (local collections). Saving
// writes files; the running app picks them up, and asks the person to approve
// anything new before it runs.

import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { compileFunction } from 'node:vm'
import { COMMAND_GUIDE, COMMAND_NAME, type CommandsState } from '@shared/commands'
import { WIDGET_GUIDE, WIDGET_NAME, type WidgetInfo } from '@shared/widgets'
import { COLLECTION, dataCall, type Doc } from '../data-store'
import { downloadFile, saveLocalFile } from '../data-files'
import { saveTheme } from '../theme-store'
import { MOBILE_GUIDE, STEPS } from '@shared/mobile'
import { isPattern } from '@shared/bus'
import type { ThemePatch } from '@shared/theme'
import type { ThemeInfo } from '@shared/themes'

type Result = { text: string; isError?: boolean }

const DIR = process.env.MINE_DIR!

/** Ask the running app something over its local pipe. */
export function app<T>(method: string, args: Record<string, unknown> = {}, wait = 20_000): Promise<T> {
  const path = process.env.MINE_PIPE
  const token = process.env.MINE_TOKEN
  if (!path || !token) return Promise.reject(new Error('mine isn’t reachable from here.'))
  return new Promise((ok, fail) => {
    const sock = connect(path)
    let buf = ''
    sock.setEncoding('utf8')
    sock.setTimeout(wait, () => sock.destroy(new Error('mine didn’t answer.')))
    // the run goes with every ask, so mine answers for the screen this run started on
    sock.on('connect', () => sock.write(JSON.stringify({ run: process.env.MINE_RUN_ID ?? '', ...args, method, token }) + '\n'))
    sock.on('data', (c) => (buf += c))
    sock.on('end', () => {
      try {
        const r = JSON.parse(buf)
        if (r.error) fail(new Error(r.error))
        else ok(r.value as T)
      } catch {
        fail(new Error('mine sent back something unreadable.'))
      }
    })
    sock.on('error', fail)
  })
}

/** What other screens' connections synced, which the screen in view doesn't show. Nothing's hidden if mine isn't running. */
const hidden = async () => new Set(await app<string[]>('hiddenSources').catch(() => [] as string[]))

function writeAtomic(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, file)
}

const json = (v: unknown) => '```json\n' + JSON.stringify(v, null, 2) + '\n```'
const str = { type: 'string' }
const strs = { type: 'array', items: { type: 'string' } }
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })

export const ABILITY_TOOLS = [
  {
    name: 'list_abilities',
    description:
      'See what the person has added to mine: their commands (instant actions), widgets (interactive cards), data collections, and anything waiting for their approval or failing to load. Check here before making something new.',
    inputSchema: obj({}),
  },
  {
    name: 'ui_context',
    description:
      'What the person sees in mine right now: the screen in view, every widget on it (with the collections each shows, where it sits and its props), and the widget they selected, with the sources and connections that fill its data. When they ask about "this", "it" or "here", or about something on their screen, look here first. It changes as they click around.',
    inputSchema: obj({}),
  },
  {
    name: 'get_widget',
    description:
      'Everything about one widget, mine’s own or the person’s: its setup (widget.json: title, description, the collections it reads, size), the screens it’s placed on with their props, each collection it shows with a few sample documents and a count, the sources and connections that fill them (what each calls, how it picks fields, when it last synced, any error), and its files with their text (index.html, scripts, mock.json). Use it before answering about what a widget shows, explaining why it looks wrong, or changing it. Give file to read one long file in full.',
    inputSchema: obj(
      {
        name: { type: 'string', description: 'Its id ("work.native", "todo-list"), folder name or title.' },
        file: { type: 'string', description: 'Optional: one file in its folder, by relative path, to read in full.' },
      },
      ['name'],
    ),
  },
  {
    name: 'save_command',
    description: `Create or replace a mine command: an instant action the fast decisions model can pick from what the person says, with no agent involved. Use it when the person wants mine to be able to do something new and quick (minimize the window, open a folder, log a thing).\n\n${COMMAND_GUIDE}\n\nThe person must approve it in mine before it runs. Tell them it's waiting for their OK. Once approved, test it with run_command.`,
    inputSchema: obj(
      { name: { type: 'string', description: 'lowercase-with-dashes; the file name' }, source: { type: 'string', description: 'The whole .js file.' } },
      ['name', 'source'],
    ),
  },
  { name: 'remove_command', description: 'Delete one of the person’s commands.', inputSchema: obj({ name: str }, ['name']) },
  {
    name: 'run_command',
    description: 'Run a mine command now, e.g. to test one you made or to do something the person asked for. params maps each param to one of its option values.',
    inputSchema: obj({ name: str, params: { type: 'object', additionalProperties: { type: 'string' } } }, ['name']),
  },
  {
    name: 'save_widget',
    description: `Create or replace a mine widget.\n\n${WIDGET_GUIDE}\n\nA new widget goes straight onto the person's screen, waiting for their OK; replacing one leaves it where it is.`,
    inputSchema: obj(
      {
        name: { type: 'string', description: 'lowercase-with-dashes; the folder name' },
        title: str,
        description: { type: 'string', description: 'What it is and does. The decisions model reads this.' },
        examples: { ...strs, description: '2-5 ways the person might ask to see it.' },
        data: { ...strs, description: 'Collections it reads or changes.' },
        camera: { type: 'boolean', description: 'true if it shows the webcam’s live video (mine.camera). The person’s approval names it.' },
        microphone: { type: 'boolean', description: 'true if it hears the microphone (mine.microphone), e.g. to record video with sound. The person’s approval names it.' },
        events: { ...strs, description: 'Events it sends or hears (mine.events), like "lights.*". The person’s approval names them.' },
        folders: { ...strs, description: 'Full paths of folders on this computer it plays videos, pictures or sound from (mine.folders). The person’s approval names them.' },
        html: { type: 'string', description: 'index.html: the whole widget, inline CSS and JS.' },
        mock: {
          type: 'object',
          description: 'mock.json: sample data for the marketplace preview, { props: {...}, data: { <collection>: [docs] } }. Realistic, never the person\u2019s real data.',
        },
        size: { type: 'object', description: 'Starting size on a screen in grid cells, { w, h } (12 columns; rows 72px).' },
        minSize: { type: 'object', description: 'Smallest size it works at, { w, h }.' },
        files: { type: 'object', additionalProperties: { type: 'string' }, description: 'Optional extra text files by relative path.' },
      },
      ['name', 'title', 'description', 'html', 'mock'],
    ),
  },
  {
    name: 'permission_prompt',
    description:
      'Claude Code calls this to ask the person before a tool runs. It waits for their click in mine. Don’t call it yourself; it approves nothing.',
    // loose on purpose: Claude Code may send more fields than these
    inputSchema: { type: 'object', properties: { tool_name: str, input: { type: 'object' }, tool_use_id: str }, required: ['tool_name', 'input'] },
  },
  {
    name: 'save_theme',
    description:
      'Put a theme in mine’s theme marketplace, on the person’s shelf, so they can apply it any time. Same shape as set_theme (light, dark, fonts, radius), validated the same way. Use it when the person likes a look you made, or asks for a theme to keep. It doesn’t apply it: set_theme does that.',
    inputSchema: obj(
      {
        name: { type: 'string', description: 'The theme’s name, e.g. "Harbour".' },
        description: { type: 'string', description: 'One or two plain sentences on its mood.' },
        theme: { type: 'object', description: 'A theme patch: { light, dark, fonts, radius }, like set_theme takes.' },
      },
      ['name', 'theme'],
    ),
  },
  { name: 'remove_widget', description: 'Delete one of the person’s widgets.', inputSchema: obj({ name: str }, ['name']) },
  {
    name: 'show_widget',
    description: 'Show a widget in the conversation, under your reply. props reach it as mine.props.',
    inputSchema: obj({ name: str, props: { type: 'object' } }, ['name']),
  },
  {
    name: 'data_list',
    description:
      'mine’s local data store: list the documents in a collection, optionally only those whose fields equal `where`. Without a collection, lists the collections. Commands, widgets and you share this data.',
    inputSchema: obj({ collection: str, where: { type: 'object' } }),
  },
  { name: 'data_get', description: 'Read one document from a collection.', inputSchema: obj({ collection: str, id: str }, ['collection', 'id']) },
  {
    name: 'data_put',
    description:
      'Add or replace a document (a JSON object) in a collection, creating the collection if needed. Without an id, one is made. Widgets watching the collection update straight away. Answers with the id, not the document.',
    inputSchema: obj({ collection: str, doc: { type: 'object' } }, ['collection', 'doc']),
  },
  {
    name: 'data_patch',
    description: 'Change some fields of a document. Each field given is replaced whole; the rest stay. Answers with a short confirmation, not the document.',
    inputSchema: obj({ collection: str, id: str, fields: { type: 'object' } }, ['collection', 'id', 'fields']),
  },
  { name: 'data_remove', description: 'Delete a document.', inputSchema: obj({ collection: str, id: str }, ['collection', 'id']) },
  {
    name: 'save_file',
    description:
      'Keep an image, video or audio file on disk for a collection, instead of putting base64 in its documents. Give url (a public https address; mine downloads it, sending no one’s details) or path (a file on this computer). It answers with a src like "/_files/<collection>/<name>.png": put that in a document’s field, and a widget that lists the collection in its data shows it with <img src> (or <video>/<audio>), as is. Use the value as given: on a shared screen it arrives with a prefix (/w/…/_files/…), so never check that it starts with /_files/. The same bytes saved twice are one file; files no document mentions are cleared after a day. png, jpg, gif, webp, avif, svg, ico, mp4, webm, mp3, wav and ogg, up to 25 MB.',
    inputSchema: obj(
      {
        collection: str,
        url: { type: 'string', description: 'A public https address to download.' },
        path: { type: 'string', description: 'Or a file on this computer to copy in.' },
      },
      ['collection'],
    ),
  },
  {
    name: 'camera_still',
    description:
      'Take a still from the person’s webcam (the camera they chose in mine), to see what’s in front of it. mine asks the person first, every time unless they said always for this folder. It answers with the path of a PNG: Read it to see it. Give collection to keep it there too: you get a src like "/_files/<collection>/<name>.png" to put in a document, so a widget that lists the collection shows it. For a live feed in a widget, make a widget with "camera": true instead (see save_widget).',
    inputSchema: obj({ collection: { type: 'string', description: 'Optional: a collection to keep the still for, so widgets can show it.' } }),
  },
  {
    name: 'add_voice_words',
    description:
      'Teach mine more ways the speech model writes one of the person’s words, so it’s put back as they meant it before the message is sent (the same list as Settings, Voice; "econect" or "here we connect" for IwiConnect). Use it when they ask, or offer it when a name of theirs came through wrong. mine asks the person first, every time. An existing word gets the new forms added; a new one is made. Never add ordinary words or phrases they’d also say meaning something else: every match is swapped.',
    inputSchema: obj(
      {
        meant: { type: 'string', description: 'The word or name as they mean it, e.g. "IwiConnect".' },
        heard: { type: 'array', items: { type: 'string' }, description: 'How the speech model wrote it, e.g. ["econect", "here we connect"].' },
      },
      ['meant', 'heard'],
    ),
  },
  {
    name: 'list_connections',
    description:
      'The tools the person uses every day, joined to mine: mine’s catalogue of services (with the ways each can connect, and whether signing in is open yet), the person’s connections and how far through each checklist they are, the sources syncing data into collections, and the standard collections mine’s own widgets show (work, agenda, messages). Its secrets field says where the person’s tokens live (their vault, or this computer) and how mine makes calls with them on your behalf. Check here first.',
    inputSchema: obj({}),
  },
  {
    name: 'suggest_connection',
    description: `Put a tool the person uses on their connection checklist, which mine shows them as steps to follow (sign in, or make and paste a token). Use it whenever they mention a tool they use ("I use Jira daily"). For one of mine's services, give service (its id from list_connections) and why; mine knows the steps. Prefer signing in (OAuth) when that way is ready; pass way to choose another. For anything else, design it yourself: name, why, way, steps and logo (the logo's https address or the service's website; mine fetches the icon and shows it, so the person knows what they're connecting).

way is one of:
- { kind: "mcp", url, auth: "oauth" }: the service's remote MCP server, signed in through the browser. Best when one exists.
- { kind: "mcp", url, auth: "fields", fields: [...], headers: { "Authorization": "Bearer {{token}}" } }
- { kind: "api", base, hosts, auth: "fields", fields: [...], headers, test?: { path, account? }, writes? }: a web API read with GETs. hosts are the only hosts the person's details are ever sent to. In base and headers, {{key}} is a field's value and {{base64:a:b}} is "a:b" in base64.
- { kind: "api", base, hosts, auth: "oauth", oauth: { authorize, token, scopes, client }, writes? }: needs mine registered with the service.
writes (api only): the verbs agents may also change things with, any of "POST", "PUT", "PATCH", "DELETE", e.g. ["POST", "PUT"] to move and comment on Jira issues. Leave it out for a connection that only reads. Each change still asks the person first; sources only ever read.
- { kind: "local" }: programs already signed in on this computer (gh, az, aws, kubectl...). No credentials and no steps; it's connected straight away. Give opens (e.g. ["github.com"]) so widgets can open links it syncs. Its sources run commands (see save_source).
fields: [{ key, label, placeholder?, secret?: true for tokens, url?: true for addresses, help? }]. steps: what the person does before that, as [{ kind: "link", label, url, detail? } | { kind: "confirm", label } | { kind: "note", label }]. Be exact: name the page, the button and what to copy. mine adds the sign-in, the fields and a check itself.

You never see what the person types into a secret field, and you can't fill one in. Tell them in a sentence what to do, and that the checklist is on their screen.`,
    inputSchema: obj({
      service: { type: 'string', description: 'One of mine’s services, by id.' },
      why: { type: 'string', description: 'Why, in their terms: "So your Jira issues show on your Work screen."' },
      way: { description: 'For mine’s services: which way, by index. For your own: the way object.' },
      fields: { type: 'object', description: 'Non-secret values you already know, e.g. { "site": "acme.atlassian.net" }.' },
      name: { type: 'string', description: 'Your own connection’s name.' },
      steps: { type: 'array', items: { type: 'object' } },
      opens: { ...strs, description: 'Hosts its widgets may open links to, e.g. ["app.example.com"].' },
      logo: {
        type: 'string',
        description:
          'Required for your own: the https address of the service’s logo (png, svg or ico), or its website, where mine finds the icon. mine shows it on the checklist so the person can see which service they’re trusting.',
      },
    }),
  },
  {
    name: 'connection_tools',
    description:
      'What you can read from a connected service: an MCP connection’s tools (with whether each only reads, and "app" for a tool that ships an MCP App view, which save_app_widget turns into a widget), or a web API connection’s base address, mine’s ready-made sources for it, whether it takes file uploads, which extra headers it allows, and worked examples of calls.',
    inputSchema: obj({ connection: str }, ['connection']),
  },
  {
    name: 'connection_call',
    description:
      'Read from a connected service on the person’s behalf, to see what its data looks like before you make a source or a widget. For MCP: { connection, tool, args }. A tool that might change something asks the person first. For a web API: { connection, path, query?, format? } reads with a GET (query values can use {{$now}}, {{$today}}, {{$in:7d}}, {{$ago:1d}}); { connection, method, path, body } makes a change with one of the verbs its connection lists in writes (connection_tools says which), after the person OKs that exact call, unless a standing approval they gave covers it. For a JSON body too big to write out (a whole agent session for a trajectory model), give bodyFile instead of body: the full path of a .json file, up to 20 MB, that mine reads and sends as is. To keep a long answer out of your context, give responseFile: the full path of a .json file (in a folder that exists) that mine writes the answer to; you get back only where it went. To upload files (Jira attachments: screenshots, videos, PDFs), give files instead of body: { connection, method: "POST", path, headers?, files: [{ field, path, name? }], fields? }; mine reads each file from disk by its full path and sends them as multipart/form-data, so never read or base64 them yourself. headers takes only the extra ones the connection allows (connection_tools lists them, e.g. X-Atlassian-Token); mine adds the auth itself. For a local connection: { connection, command, args, cwd?, format? } runs the program once, without a shell (args is a list of strings, one per argument), after the person OKs that exact command; you get back its parsed output, the same shape a source would see. Ask for small pages.',
    inputSchema: obj({
      connection: str,
      tool: str,
      args: { description: 'MCP: the tool’s arguments, an object. Local: the program’s arguments, a list of strings.' },
      path: str,
      query: { type: 'object', additionalProperties: { type: 'string' } },
      method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], description: 'Web API: GET (the default) reads; the others change something and ask the person first.' },
      body: { description: 'Web API: the JSON body of a change. Not with files.' },
      bodyFile: { type: 'string', description: 'Web API changes: the full path of a .json file (up to 20 MB) that mine reads from disk and sends as the body, for one too big to write out. Instead of body.' },
      responseFile: { type: 'string', description: 'The full path of a .json file mine writes the answer to, instead of returning it (any call). The folder must exist; never inside mine’s own folder.' },
      headers: { type: 'object', additionalProperties: { type: 'string' }, description: 'Web API changes: extra headers the connection allows (connection_tools lists them), e.g. { "X-Atlassian-Token": "no-check" }. Never auth: mine adds that.' },
      files: {
        type: 'array',
        description: 'Web API: files to upload as multipart/form-data, read from disk by mine. Up to 20; png, jpg, webp, gif, pdf, mp4, webm, html, txt, json, csv or zip; 25 MB each unless the connection says otherwise.',
        items: obj({ field: { type: 'string', description: 'The part name, e.g. "file" (Jira).' }, path: { type: 'string', description: 'The file’s full path.' }, name: { type: 'string', description: 'The name to send; defaults to the file’s own. Keep its ending.' } }, ['path']),
      },
      fields: { type: 'object', additionalProperties: { type: 'string' }, description: 'Web API uploads: extra text parts sent with files.' },
      command: { type: 'string', description: 'Local: the program to run, e.g. "gh". Found on PATH.' },
      cwd: { type: 'string', description: 'Local: the full path to run it in. Defaults to the person’s home folder.' },
      format: { type: 'string', enum: ['json', 'jsonl', 'lines', 'ics'], description: 'Web API: json or ics. Local: json (default; several values in a row are read as pages), jsonl, or lines.' },
    }, ['connection']),
  },
  {
    name: 'save_app_widget',
    description: `Make a widget of an MCP App: a view an MCP server ships with one of its tools (connection_tools marks those tools with "app", their ui:// page). mine fetches the page from the person's connection and keeps it as one of their widgets, so it goes on screens and in the marketplace like any other. Each time it shows, mine calls the tool with args and hands the view its result; the view can call that server's other tools too. Calls that might change something in the person's account ask them first. It runs sandboxed, able to reach only the sites its page declares (shown to the person when they approve it), and takes mine's theme from its host context.

Try the tool with connection_call first to see its result. mock is { toolResult }: a realistic, made-up result in the tool's own shape ({ content: [...], structuredContent?: {...} }) that the marketplace preview shows instead of calling the tool. Never the person's real data.

A new one goes straight onto the person's screen. They must approve it before it shows (and again after any change). show_widget shows it in the conversation too.`,
    inputSchema: obj(
      {
        connection: str,
        tool: { type: 'string', description: 'The tool whose app it is.' },
        args: { type: 'object', description: 'What mine calls the tool with each time the widget shows.' },
        name: { type: 'string', description: 'lowercase-with-dashes; the widget’s folder name' },
        title: str,
        description: { type: 'string', description: 'What it shows. The decisions model reads this.' },
        examples: { ...strs, description: '2-5 ways the person might ask to see it.' },
        size: { type: 'object', description: 'Starting size on a screen in grid cells, { w, h } (12 columns; rows 72px).' },
        minSize: { type: 'object', description: 'Smallest size it works at, { w, h }.' },
        mock: { type: 'object', description: '{ toolResult }: a made-up result of the tool for previews.' },
      },
      ['connection', 'tool', 'name', 'title', 'description', 'mock'],
    ),
  },
  {
    name: 'save_source',
    description: `Keep data from a connection flowing into a collection, every so often, so widgets show it. Prefer a standard collection (work, agenda, messages) so mine's own widgets show it with nothing more to build; otherwise use a new collection and build a widget for it (save_widget with data: [collection]).

call is one of:
- { tool, args } for MCP (a tool that only reads).
- { path, query?, format? } for a web API.
- { command, args, cwd?, format? } for a local connection: runs a program on the person's computer, never through a shell, so each argument is its own string. format is json (the default; several JSON values in a row, like a paginated CLI prints, are read as pages, and pick.items applies to each), jsonl or lines. It gets 30 seconds and 8 MB of output. Example: { command: "gh", args: ["api", "search/issues?q=review-requested:@me+is:open+is:pr", "--paginate"] } with pick { items: "items", id: "id", fields: { title: "title", url: "html_url", key: "{{repository_url}}#{{number}}", service: "=GitHub", changed: "updated_at" } }.
pick turns the answer into documents: { items: "path.to.list", id: "path.to.id", fields: { title: "fields.summary", url: "{{@site}}/browse/{{key}}", service: "=Jira" } }, where a field is a dotted path into each item, a template ({{path}} reads the item, {{@key}} a connection field), or a fixed value after "=". Add files: ["thumb"] to name document fields holding a public https address of a picture, video or sound: mine downloads each and the field becomes its /_files src, so widgets show it offline and shared screens carry it (prefer this to a widget reading a folder). Try the call with connection_call first and check the shape.

The person must approve it in mine before it runs (and again after any change). Tell them it's waiting for their OK.`,
    inputSchema: obj(
      {
        connection: str,
        title: { type: 'string', description: 'e.g. "My open Linear issues"' },
        what: { type: 'string', description: 'What it fetches, in plain words, for the approval card.' },
        call: {
          type: 'object',
          description: 'MCP { tool, args }, web API { path, query?, format? }, or local { command, args: string[], cwd?, format?: "json" | "jsonl" | "lines" }.',
        },
        every: { type: 'number', description: 'Minutes between syncs, 5 to 1440. 15 is a good default.' },
        into: { type: 'string', description: 'The collection to fill.' },
        pick: { type: 'object' },
        id: { type: 'string', description: 'To replace one you made before.' },
      },
      ['connection', 'title', 'call', 'into'],
    ),
  },
  { name: 'sync_source', description: 'Run an approved source now and see how it went.', inputSchema: obj({ id: str }, ['id']) },
  { name: 'remove_source', description: 'Stop a source and take what it synced out of its collection.', inputSchema: obj({ id: str }, ['id']) },
  {
    name: 'list_events',
    description:
      'mine’s usage events: every event mine can send (widget.added, command.run…) with what each carries, the routes that send them somewhere (and whether the person has said yes to each), and whether sharing is paused. Events never carry what the person said, typed or opened.',
    inputSchema: obj({}),
  },
  {
    name: 'save_event_route',
    description: `Send mine's usage events to an analytics tool through one of the person's connections on this screen. It sends nothing until the person clicks Share in Settings (Usage events), and only events from then on; tell them it's waiting there.

- PostHog: { connection, name, format: "posthog", url: "https://us.i.posthog.com/batch/" (eu.i.posthog.com for EU, or their own host), key: "{{@projectKey}}" }. For mine's PostHog service the person can also click "Send here" in Settings themselves.
- Anything that takes JSON: { connection, name, format: "json", url } POSTs { source, version, anonymousId, events: [{ event, at, props }] } with the connection's own headers.
url must be on one of the connection's hosts. events: names from list_events, or ["*"] (the default) for all.`,
    inputSchema: obj(
      {
        connection: str,
        name: { type: 'string', description: 'What the person sees, e.g. "PostHog: mine product".' },
        format: { type: 'string', enum: ['posthog', 'json'] },
        url: str,
        key: { type: 'string', description: 'PostHog: the project key, or {{@field}} to read it from the connection.' },
        events: strs,
        id: { type: 'string', description: 'To replace one you made before.' },
      },
      ['connection', 'name', 'format', 'url'],
    ),
  },
  {
    name: 'list_mobile',
    description:
      'The person’s phone and everything made for it: whether phones are turned on and which are connected, every phone page with its whole definition, every reaction (what mine does when an event happens, whether it’s waiting for the person’s OK, and its last error), and the last events with what they carried. Look here before making a page or reaction, and when one doesn’t do what it should.',
    inputSchema: obj({}),
  },
  {
    name: 'save_mobile_page',
    description: `Create or replace a page on the person’s phone. It shows there at once.\n\n${MOBILE_GUIDE}`,
    inputSchema: obj(
      {
        name: { type: 'string', description: 'lowercase-with-dashes. The same name again changes that page.' },
        title: { type: 'string', description: 'Shown at the top of the page and on the phone’s home.' },
        icon: { type: 'string', description: 'A Lucide icon for it on the phone’s home.' },
        data: { ...strs, description: 'Collections it reads or changes.' },
        state: { type: 'object', description: 'The page’s own values, with what they start as.' },
        on: { type: 'object', description: 'Event name (or "lights.*") to actions, run while the page is open.' },
        center: { type: 'boolean' },
        scroll: { type: 'boolean' },
        full: { type: 'boolean' },
        awake: { type: 'boolean' },
        body: { type: 'object', description: 'The root node.' },
        show: { type: 'boolean', description: 'Open it on the phone now. A new page opens unless this is false; a changed one updates in place unless it’s true.' },
      },
      ['name', 'title', 'body'],
    ),
  },
  { name: 'remove_mobile_page', description: 'Take a page off the person’s phone. Its data stays.', inputSchema: obj({ name: str }, ['name']) },
  {
    name: 'save_reaction',
    description: `Say what mine does when an event happens, whoever sends it: a phone page, a widget, a command or you. Steps run in order, and one that fails stops the rest:\n${Object.entries(STEPS)
      .map(([k, s]) => `- ${k}: ${s.what}. ${s.needs.map((n) => `${n}*`).concat(s.has).join(', ')}${s.approve ? ' (needs the person’s OK)' : ''}`)
      .join('\n')}\n\nAny text can hold {{ }}, as in a phone page, reading event.data.<field>, event.name, event.from.name and result (what the step before answered: a command’s words, or a request’s JSON). What a step acts through (command, connection, method, tool, collection, event, page) must be written out. when, if given, is a {{ }} that must be true. Give run a command that exists (list_abilities), or make it first with save_command. A request that changes something in the person’s account still asks them each time, unless a standing approval covers it. A reaction with a step that needs their OK does nothing until they give it, in the card mine shows, and again after any change.`,
    inputSchema: obj(
      {
        id: { type: 'string', description: 'lowercase-with-dashes. The same id again replaces it.' },
        title: { type: 'string', description: 'What it does, for the person: "Toggle the lights".' },
        on: { type: 'string', description: 'The event: "lights.toggle", or "lights.*" for all under it.' },
        when: { type: 'string', description: 'Optional: "{{ event.data.count > 3 }}".' },
        do: { type: 'array', items: { type: 'object' }, description: 'The steps: [{ "do": "run", "command": "toggle-lights" }].' },
      },
      ['id', 'title', 'on', 'do'],
    ),
  },
  { name: 'remove_reaction', description: 'Delete a reaction.', inputSchema: obj({ id: str }, ['id']) },
  {
    name: 'emit_event',
    description:
      'Send an event, as if something happened: reactions to it run, widgets listening hear it, and the page open on the person’s phone hears it in its on. Use it to tell a phone page something, or to try a reaction. Names are lowercase words joined with dots. (list_events is something else: mine’s own usage events.)',
    inputSchema: obj({ event: str, data: { type: 'object' } }, ['event']),
  },
  {
    name: 'job_start',
    description:
      'Hand mine a long, multi-step job ("finish these three tickets one at a time"). mine owns it, not this conversation: it runs a worker agent per item in this folder, keeps the job on disk, restarts a worker that dies from its last checkpoint, moves on to the next item by itself, carries on if the conversation closes or mine restarts, and notifies the person when it stalls, fails, needs them or finishes. Use it instead of a background sub-agent for anything that takes more than one sitting.',
    inputSchema: obj(
      {
        title: { type: 'string', description: 'Short: "Finish ENG-142, ENG-150 and ENG-151".' },
        brief: {
          type: 'string',
          description:
            'Everything a worker needs, as the person put it: the process to follow for each item, and the end state that counts as finished (e.g. "PR open with CI green, ready for human review").',
        },
        items: {
          type: 'array',
          description: 'The work, in order. One item for a single task.',
          items: obj({ title: str, key: { type: 'string', description: 'An outside key, like a ticket’s.' }, detail: { type: 'string', description: 'What’s particular to this item.' } }, ['title']),
        },
        itemsAtOnce: { type: 'number', description: 'How many items run at the same time. 1 (one at a time) unless the person says otherwise.' },
        heavy: { type: 'boolean', description: 'Counts against mine’s limit on heavy jobs at once (default true). false for light work. Whatever this says, jobs in the same repo run one at a time.' },
        resources: { ...strs, description: 'What it holds while running, so no other job takes it at the same time: "docker:shop", "port:3000", "e2e-suite".' },
        cleanup: {
          type: 'array',
          description: 'Commands to run when it ends (finished, failed or cancelled), each after the person OKs it: { command, args, cwd? }, run without a shell.',
          items: obj({ command: str, args: strs, cwd: str }, ['command', 'args']),
        },
        approvals: {
          type: 'array',
          description:
            'Changes through connections its workers will make again and again (attaching evidence to each ticket), so the person OKs them once before it starts instead of at every call: { connection, method, path }, where path is a pattern and * stands for one segment, e.g. { connection: "jira", method: "POST", path: "/rest/api/3/issue/*/attachments" }. POST, PUT or PATCH only; they last as long as the job. Calls they don’t cover still ask.',
          items: obj({ connection: str, method: { type: 'string', enum: ['POST', 'PUT', 'PATCH'] }, path: str }, ['connection', 'method', 'path']),
        },
      },
      ['title', 'brief', 'items'],
    ),
  },
  {
    name: 'jobs_status',
    description:
      'What mine’s jobs are really doing now: each job’s state, current item and step, last heartbeat and restarts; with id, its items, checkpoints and recent log. Check here before telling the person whether anything is running: a job is only running if this says so with a recent heartbeat.',
    inputSchema: obj({ id: str }),
  },
  {
    name: 'job_control',
    description: 'Pause, resume, cancel, retry an item (from its last checkpoint) or skip an item of a mine job. Without id, the latest job that fits. A paused or cancelled job never resumes on its own.',
    inputSchema: obj(
      { id: str, action: { type: 'string', enum: ['pause', 'resume', 'cancel', 'retry', 'skip'] }, item: { type: 'string', description: 'For retry and skip: the item’s id, key or title. Default: the current one.' } },
      ['action'],
    ),
  },
  {
    name: 'job_checkpoint',
    description:
      'For a job’s worker only: keep where you are on your item, at every step boundary. If you stop, the next worker starts from here, so be exact.',
    inputSchema: obj(
      {
        step: { type: 'string', description: 'The step you’ve reached, in a few words: "tests green".' },
        done: { type: 'string', description: 'What’s done so far.' },
        next: { type: 'string', description: 'What comes next.' },
        refs: { type: 'object', additionalProperties: { type: 'string' }, description: 'What you made or use outside mine: { branch, pr, ci, … }.' },
      },
      ['step', 'done', 'next'],
    ),
  },
  {
    name: 'job_item',
    description:
      'For a job’s worker only: say how your item ended, then stop. done when it reached the end state the brief names; failed when it can’t be done (say why); waiting when a person must act (say exactly what). mine moves on to the next item itself.',
    inputSchema: obj({ state: { type: 'string', enum: ['done', 'failed', 'waiting'] }, note: str }, ['state']),
  },
  { name: 'job_log', description: 'For a job’s worker only: add a line to the job’s log.', inputSchema: obj({ text: str }, ['text']) },
]

export const ABILITY_NAMES = new Set(ABILITY_TOOLS.map((t) => t.name))

export async function abilityCall(name: string, input: Record<string, any>): Promise<Result> {
  switch (name) {
    case 'list_abilities': {
      const [cmds, wids, themes] = await Promise.all([
        app<CommandsState>('list'),
        app<WidgetInfo[]>('widgets'),
        app<ThemeInfo[]>('themes').catch(() => [] as ThemeInfo[]),
      ])
      return {
        text: [
          `Commands (in ${cmds.dir}):`,
          json(cmds.commands.map(({ name, title, description, examples, params, canUndo }) => ({ name, title, description, examples, params, canUndo }))),
          'mine\u2019s own commands (run them with run_command too):',
          json(cmds.app.map(({ name, description, params }) => ({ name, description, params }))),
          cmds.pending.length ? `Waiting for the person's approval: ${cmds.pending.map((p) => p.name).join(', ')}` : '',
          cmds.errors.length ? `Failed to load:\n${cmds.errors.map((e) => `- ${e.file}: ${e.message}`).join('\n')}` : '',
          'Widgets:',
          json(
            wids.map(({ id, source, title, description, data, size, approved, error }) => ({
              id,
              source: source === 'native' ? 'mine\u2019s own' : 'the person\u2019s',
              title,
              description,
              data,
              size,
              approved,
              error,
            })),
          ),
          'Themes in the marketplace (apply one with run_command apply-theme; add one with save_theme):',
          json(themes.map(({ id, name, description, source }) => ({ id, name, description, source: source === 'native' ? 'mine’s own' : 'the person’s' }))),
          'Data collections:',
          json(dataCall(DIR, 'collections', [])),
        ]
          .filter(Boolean)
          .join('\n'),
      }
    }
    case 'ui_context':
      return { text: json(await app('uiContext')) }
    case 'get_widget': {
      const file = input.file ? String(input.file) : undefined
      const d = await app<Record<string, any>>('widgetDetail', { name: String(input.name ?? ''), ...(file ? { file } : {}) })
      if (file) return { text: `${d.file} in ${d.widget}:\n\n${d.text}` }
      // what its collections hold now: a count and a few documents each, as data_list would show them
      const away = await hidden()
      for (const [c, about] of Object.entries((d.collections ?? {}) as Record<string, Record<string, unknown>>)) {
        try {
          const docs = dataCall(DIR, 'list', [c], away) as unknown[]
          about.documents = docs.length
          about.sample = docs.slice(0, 3)
        } catch (err) {
          about.unreadable = (err as Error).message
        }
      }
      const { files = [], ...rest } = d
      return {
        text: [
          json(rest),
          ...(files as { path: string; bytes: number; text?: string; note?: string }[]).map((f) =>
            f.text !== undefined ? `--- ${f.path} (${f.bytes} bytes)\n${f.text}` : `--- ${f.path} (${f.bytes} bytes): ${f.note}`,
          ),
        ].join('\n\n'),
      }
    }
    case 'save_command': {
      const n = String(input.name ?? '')
      if (!COMMAND_NAME.test(n)) return { text: 'name must be lowercase-with-dashes, like minimize-window.', isError: true }
      const source = String(input.source ?? '')
      try {
        // compile only, to catch syntax errors; nothing runs until the person approves it
        compileFunction(source, ['exports', 'require', 'module', '__filename', '__dirname'], { filename: `${n}.js` })
      } catch (err) {
        return { text: `That doesn't compile: ${(err as Error).message}`, isError: true }
      }
      writeAtomic(join(DIR, 'commands', `${n}.js`), source)
      const s = await app<CommandsState>('reload').catch(() => null)
      const waiting = s?.pending.some((p) => p.name === n)
      return {
        text: waiting
          ? `Saved ${n}. mine is showing the person an approval card; it can't run until they approve it. Ask them to, then test it with run_command.`
          : s?.errors.find((e) => e.file.endsWith(`${n}.js`))?.message
            ? `Saved, but it failed to load: ${s.errors.find((e) => e.file.endsWith(`${n}.js`))!.message}`
            : `Saved ${n}. It's live.`,
      }
    }
    case 'remove_command': {
      const n = String(input.name ?? '')
      if (!COMMAND_NAME.test(n)) return { text: 'Not a command name.', isError: true }
      rmSync(join(DIR, 'commands', `${n}.js`), { force: true })
      await app('reload').catch(() => null)
      return { text: `Removed ${n}.` }
    }
    case 'run_command': {
      const r = await app<{ ok: boolean; say?: string; view?: unknown; error?: string }>('run', {
        name: String(input.name ?? ''),
        params: input.params ?? {},
      })
      if (!r.ok) return { text: r.error ?? 'It failed.', isError: true }
      return { text: [r.say ?? 'Done.', r.view ? `It showed:\n${json(r.view).slice(0, 4000)}` : ''].filter(Boolean).join('\n') }
    }
    case 'save_widget': {
      const n = String(input.name ?? '')
      if (!WIDGET_NAME.test(n)) return { text: 'name must be lowercase-with-dashes, like todo-list.', isError: true }
      const data = Array.isArray(input.data) ? input.data.map(String) : []
      const bad = data.find((c: string) => !COLLECTION.test(c))
      if (bad) return { text: `"${bad}" isn't a collection name. Use lowercase letters, digits, - and _.`, isError: true }
      const odd = Array.isArray(input.events) ? input.events.find((e: unknown) => !isPattern(e)) : undefined
      if (odd !== undefined) return { text: `"${odd}" isn't an event name. Use lowercase words joined with dots, like lights.toggle, or lights.*`, isError: true }
      const dir = join(DIR, 'widgets', n)
      const isNew = !existsSync(dir)
      const meta = {
        title: input.title,
        description: input.description,
        examples: input.examples ?? [],
        data,
        ...(input.camera === true ? { camera: true } : {}),
        ...(input.microphone === true ? { microphone: true } : {}),
        ...(Array.isArray(input.events) && input.events.length ? { events: input.events.map(String) } : {}),
        ...(Array.isArray(input.folders) && input.folders.length ? { folders: input.folders.map(String) } : {}),
        size: input.size,
        minSize: input.minSize,
      }
      writeAtomic(join(dir, 'widget.json'), JSON.stringify(meta, null, 2))
      writeAtomic(join(dir, 'index.html'), String(input.html ?? ''))
      if (input.mock && typeof input.mock === 'object') writeAtomic(join(dir, 'mock.json'), JSON.stringify(input.mock, null, 2))
      for (const [rel, text] of Object.entries((input.files ?? {}) as Record<string, string>)) {
        const file = resolve(dir, rel)
        if (!file.startsWith(dir + sep) || rel === 'widget.json' || rel === 'mock.json') return { text: `Can't write ${rel} there.`, isError: true }
        writeAtomic(file, String(text))
      }
      await app('reloadWidgets').catch(() => null)
      // a new widget goes straight onto the person's screen, where it waits for their OK
      const placed = isNew && (await app('place', { name: n }).then(() => true, () => false))
      return {
        text: placed
          ? `Saved widget ${n} and put it on the person’s screen, where it waits for their OK (and again after any change). Don’t add it again; show_widget also shows it in the conversation.`
          : `Saved widget ${n}. mine will ask the person to approve it (and again after any change). Show it with show_widget.`,
      }
    }
    case 'remove_widget': {
      const n = String(input.name ?? '')
      if (!WIDGET_NAME.test(n)) return { text: 'Not a widget name.', isError: true }
      rmSync(join(DIR, 'widgets', n), { recursive: true, force: true })
      await app('reloadWidgets').catch(() => null)
      return { text: `Removed widget ${n}.` }
    }
    case 'permission_prompt': {
      // the person answers in mine's window; a long wait is fine (they might be away)
      try {
        const r = await app<{ allow: boolean; message?: string; updatedInput?: unknown }>(
          'permission',
          { tool: String(input.tool_name ?? ''), input: input.input ?? {}, run: process.env.MINE_RUN_ID ?? '' },
          25 * 60_000,
        )
        return {
          text: JSON.stringify(
            // a question comes back with the person's answers in its input
            r.allow ? { behavior: 'allow', updatedInput: r.updatedInput ?? input.input ?? {} } : { behavior: 'deny', message: r.message ?? 'The person said no.' },
          ),
        }
      } catch (err) {
        return { text: JSON.stringify({ behavior: 'deny', message: `mine couldn’t ask the person: ${(err as Error).message}` }) }
      }
    }
    case 'save_theme': {
      const name = String(input.name ?? '').trim().slice(0, 60)
      if (!name) return { text: 'Give the theme a name.', isError: true }
      const { name: _n, ...patch } = (input.theme ?? {}) as Record<string, unknown>
      const r = saveTheme(join(DIR, 'themes'), name, String(input.description ?? ''), patch as ThemePatch)
      return r.error ? { text: `That theme isn’t valid: ${r.error}`, isError: true } : { text: `Saved ${name} to the theme marketplace (as ${r.id}). The person can apply it from there.` }
    }
    case 'camera_still': {
      const c = input.collection ? String(input.collection) : ''
      if (c && !COLLECTION.test(c)) return { text: `"${c}" isn't a collection name. Use lowercase letters, digits, - and _.`, isError: true }
      try {
        // it may wait for the person to say yes
        const r = await app<{ path: string; src?: string }>('cameraStill', { collection: c, run: process.env.MINE_RUN_ID ?? '' }, 25 * 60_000)
        return {
          text: [
            `A still from the person’s camera, taken just now, is at ${r.path}. Read it to see it.`,
            r.src ? `It’s kept for ${c} as src "${r.src}": put that in a document there and widgets listing ${c} show it.` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        }
      } catch (err) {
        return { text: `No still: ${(err as Error).message}`, isError: true }
      }
    }
    case 'add_voice_words': {
      try {
        // it may wait for the person to say yes
        const r = await app<{ meant: string; added: string[]; new: boolean }>('addVoiceWords', { meant: input.meant, heard: input.heard, run: process.env.MINE_RUN_ID ?? '' }, 25 * 60_000)
        if (!r.added.length) return { text: `Nothing new: mine already puts back “${r.meant}” for all of those.` }
        return { text: `${r.new ? 'Taught mine' : 'Added to'} “${r.meant}”: ${r.added.map((h) => `“${h}”`).join(', ')} now come out as “${r.meant}”.` }
      } catch (err) {
        return { text: `Not added: ${(err as Error).message}`, isError: true }
      }
    }
    case 'list_connections':
      return { text: json(await app('connections')) }
    case 'suggest_connection': {
      const r = await app<{ id: string; name: string; steps: string[]; stepsLeft: number }>('suggestConnection', input)
      return {
        text: `${r.name} is on the person’s checklist (as ${r.id}), with these steps: ${r.steps.map((s, i) => `${i + 1}. ${s}`).join(' ')}. mine is showing it to them. Once it says connected (list_connections), look at connection_tools and save a source.`,
      }
    }
    case 'connection_tools':
      return { text: json(await app('connectionTools', input, 60_000)) }
    case 'connection_call': {
      // the pipe's own envelope has a method, so a web API's verb travels as verb
      const { method: verb, ...rest } = input
      // it may wait for the person to say yes
      return { text: await app<string>('connectionCall', { ...rest, ...(verb !== undefined ? { verb } : {}), run: process.env.MINE_RUN_ID ?? '' }, 25 * 60_000) }
    }
    case 'save_app_widget': {
      const had = new Set((await app<WidgetInfo[]>('widgets').catch(() => [])).filter((w) => w.source === 'yours').map((w) => w.name))
      const r = await app<{ name: string; title: string; resource: string; wants: string[]; error?: string }>('saveAppWidget', input, 60_000)
      if (r.error) return { text: `Saved ${r.name}, but it doesn’t load: ${r.error}`, isError: true }
      // a new one goes straight onto the person's screen, where it waits for their OK
      const placed = !had.has(r.name) && (await app('place', { name: r.name }).then(() => true, () => false))
      const blocked = r.wants.length
        ? ` Its page loads from ${r.wants.join(', ')}. It may reach those sites and no others, and the approval card tells the person so.`
        : ''
      return {
        text: placed
          ? `Saved ${r.title} as widget ${r.name}, from ${r.resource}, and put it on the person’s screen, where it waits for their OK. Don’t add it again; show_widget also shows it in the conversation.${blocked}`
          : `Saved ${r.title} as widget ${r.name}, from ${r.resource}. mine is asking the person to approve it; it won’t show until they do. Then show it with show_widget.${blocked}`,
      }
    }
    case 'save_source': {
      const r = await app<{ id: string }>('saveSource', input)
      return { text: `Saved source ${r.id}. mine is asking the person to approve it; it won’t run until they do. Then sync_source runs it now.` }
    }
    case 'sync_source':
      return { text: json(await app('syncSource', input, 90_000)) }
    case 'remove_source':
      return { text: (await app<boolean>('removeSource', input)) ? 'Removed it and what it synced.' : 'There was no such source.' }
    case 'list_events':
      return { text: json(await app('events')) }
    case 'save_event_route': {
      const r = await app<{ id: string; name: string }>('saveRoute', input)
      return { text: `Saved route ${r.id} (${r.name}). It sends nothing until the person clicks Share in Settings, under Usage events. Ask them to look there.` }
    }
    case 'list_mobile':
      return { text: json(await app('mobile')) }
    case 'save_mobile_page': {
      const { name: n, show, ...page } = input
      const r = await app<{ fresh: boolean; shown: number; connected: number; on: boolean; paired: number }>('savePage', { name: n, page, show })
      const where = r.connected
        ? r.shown
          ? 'It’s open on their phone now.'
          : 'It’s on their phone now; if it was open, it changed in place.'
        : r.paired
          ? 'No phone is connected right now; it shows the next time mine is open there.'
          : `No phone has been connected yet${r.on ? '' : ', and phones are turned off'}. The person can say “connect my phone”; the page shows once it’s connected.`
      return { text: `${r.fresh ? 'Saved' : 'Changed'} the phone page ${String(n)}. ${where}` }
    }
    case 'remove_mobile_page':
      return { text: (await app<boolean>('removePage', { name: input.name })) ? `Took ${String(input.name)} off the phone.` : 'There was no such page.' }
    case 'save_reaction': {
      const r = await app<{ id: string; waiting: boolean }>('saveReaction', { reaction: input })
      return {
        text: r.waiting
          ? `Saved ${r.id}. mine is asking the person to OK what it does; until they do, its event does nothing. Tell them it’s waiting.`
          : `Saved ${r.id}. It’s live.`,
      }
    }
    case 'remove_reaction':
      return { text: (await app<boolean>('removeReaction', { id: input.id })) ? 'Removed it.' : 'There was no such reaction.' }
    case 'emit_event': {
      const r = await app<{ phones: number; reactions: string[]; waiting: string[] }>('emitEvent', { event: input.event, data: input.data })
      return {
        text: `Sent. ${r.reactions.length ? `Reactions: ${r.reactions.join(', ')}.` : 'No reaction listens for it.'}${r.waiting.length ? ` Waiting for the person’s OK, so they did nothing: ${r.waiting.join(', ')}.` : ''} ${r.phones ? `${r.phones} phone${r.phones === 1 ? '' : 's'} connected.` : 'No phone is connected.'}`,
      }
    }
    case 'job_start': {
      // with approvals, it waits for the person to OK them first
      const r = await app<{ id: string; title: string; state: string; reason?: string; items: unknown[]; approvals?: string }>('jobStart', input, 25 * 60_000)
      const ok =
        r.approvals === 'granted'
          ? ' The person OKed its standing approvals, so calls they cover won’t ask.'
          : r.approvals === 'declined'
            ? ' The person didn’t OK its standing approvals, so each of those calls will ask them.'
            : ''
      return {
        text: `Started job ${r.id}, “${r.title}”, with ${r.items.length} ${r.items.length === 1 ? 'item' : 'items'}. It’s ${r.state}${r.reason ? ` (${r.reason})` : ''}.${ok} mine runs it from here, whether or not this conversation stays open; jobs_status says how it’s really going.`,
      }
    }
    case 'jobs_status':
      return { text: await app<string>('jobs', { id: input.id ?? '' }) }
    case 'job_control':
      return { text: await app<string>('jobControl', input) }
    case 'job_checkpoint':
      return { text: await app<string>('jobCheckpoint', input) }
    case 'job_item':
      return { text: await app<string>('jobItem', input) }
    case 'job_log':
      return { text: await app<string>('jobLog', input) }
    case 'show_widget':
      // the run it came from, so it shows in that conversation even if another is on screen
      await app('show', { name: String(input.name ?? ''), props: input.props ?? {}, run: process.env.MINE_RUN_ID ?? '' })
      return { text: 'Showing it under your reply (after the person approves it, if they haven’t yet).' }
    case 'data_list':
      return input.collection
        ? { text: json(dataCall(DIR, 'list', [input.collection, input.where], await hidden())) }
        : { text: json(dataCall(DIR, 'collections', [])) }
    case 'data_get':
      return { text: json(dataCall(DIR, 'get', [input.collection, input.id], await hidden())) }
    // a write answers with a line, not the document: the agent has what it sent, and a big one costs it thousands of tokens
    case 'data_put': {
      const d = dataCall(DIR, 'put', [input.collection, input.doc]) as Doc
      return { text: `Saved ${d.id} in ${input.collection}.` }
    }
    case 'data_patch': {
      const d = dataCall(DIR, 'patch', [input.collection, input.id, input.fields], await hidden()) as Doc
      return { text: `Changed ${Object.keys(input.fields as object).join(', ') || 'nothing'} on ${d.id} in ${input.collection}.` }
    }
    case 'data_remove':
      return { text: dataCall(DIR, 'remove', [input.collection, input.id], await hidden()) ? 'Removed.' : 'There was no such document.' }
    case 'save_file': {
      const c = String(input.collection ?? '')
      if (!input.url === !input.path) return { text: 'Give url or path, one of them.', isError: true }
      try {
        const r = input.url ? await downloadFile(DIR, c, String(input.url)) : saveLocalFile(DIR, c, String(input.path))
        return { text: json(r) }
      } catch (err) {
        return { text: `mine couldn’t keep that file: ${(err as Error).message}`, isError: true }
      }
    }
  }
  return { text: `Unknown tool ${name}`, isError: true }
}
