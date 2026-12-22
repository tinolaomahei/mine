# mine desktop

Electron + React + TypeScript (electron-vite), shadcn/ui on Tailwind v4, themed with the Bloom palette from `../landing`.

```
pnpm install
pnpm run dev        # app with hot reload
pnpm run build      # production bundle in out/
pnpm run typecheck
pnpm run dist       # installer for this computer in dist/
pnpm run dist:dir   # unpacked app only, quicker
pnpm run smoke      # checks the packaged app can load speech and its resources
```

## Releasing

Installers come from `electron-builder.yml`: an NSIS setup for Windows, a dmg and zip for macOS (Apple silicon and Intel), and an AppImage, deb and rpm for Linux. They're x64 everywhere except the Apple silicon build.

`.github/workflows/release.yml` builds them all. To release, bump `version` in `package.json`, commit, then tag and push:

```
git tag v0.2.0
git push origin v0.2.0
```

Each platform builds on its own runner and runs the smoke test. The installers land on a draft GitHub release with a `SHA256SUMS` file and build provenance (`gh attestation verify <file> --repo tinolaomahei/mine`). The release stays a draft until it's published by hand. Running the workflow from the Actions tab builds everything without releasing, which is handy for trying the installers first.

Installed copies update themselves from the latest published release (`src/main/updates.ts`, using `electron-updater`). The workflow uploads `latest.yml`, `latest-mac.yml` and `latest-linux.yml` plus the blockmaps next to the installers, and `scripts/merge-mac-updates.mjs` joins the two Mac builds into one `latest-mac.yml`. mine checks about 15 seconds after it starts and every 4 hours, unless Update automatically is off in Settings. On Windows and Linux (AppImage, deb, rpm) the new version downloads in the background, its hash is checked, and it installs when mine restarts, or straight away from Settings, About. A Mac copy can only replace itself once it's signed with a Developer ID, so until then the Mac build says a new version is out and links to the release. Drafts are never offered, only published releases.

Signing is optional and switches on when the secrets are there. Without them, Windows shows a SmartScreen warning, and macOS gets an ad-hoc signature, so the first open has to go through Open Anyway in System Settings, Privacy & Security.

| Secret | What it is |
| --- | --- |
| `MAC_CERTIFICATE`, `MAC_CERTIFICATE_PASSWORD` | A Developer ID Application certificate as a base64 `.p12` |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarisation, used when the Mac certificate is set |
| `WIN_CERTIFICATE`, `WIN_CERTIFICATE_PASSWORD` | A Windows code signing certificate as a base64 `.pfx` |

`.github/workflows/ci.yml` runs on every pull request and push to `main`. It typechecks, packages the Linux app and runs the smoke test, then lints and builds the landing page.

## How it fits together

```
src/
  main/                 Node side (Electron main process)
    index.ts            window, permissions (mic only), IPC wiring
    settings.ts         settings.json in %APPDATA%/mine
    conversations.ts    saved conversations, one file each
    harness/            bring-your-own-harness: detect, spawn headless (here or over ssh), parse each stream format
    remote/             other computers: the computer list, ssh sessions and host keys, files and agent runs over ssh
    speech/             speech models from Hugging Face (sherpa-onnx), in a utility process
    decisions/          the fast layer: one provider-agnostic call to a System One model
    commands/           the command registry: worker (runs command files), starters, local pipe
    widgets.ts          widget folders (mine's own in resources/widgets, and yours), served sandboxed over mine-widget://
    screens.ts          screens: pages of widgets on a grid, in screens.json
    themes.ts           the theme marketplace's shelves: list, apply, keep the current look, remove
    permissions.ts      an agent asking before it acts, or asking a question (AskUserQuestion); only the person's click answers
    jobs.ts             long agent work mine owns, not a conversation: a worker per item, checkpoints, restarts, the watchdog, the queue
    connections/        the person's tools: catalogue, checklists, OAuth sign-in, a remote MCP client, web API reads, sources
    collections.ts      sets of the person's screens, widgets, themes and connections, as one mine.json file, out to a file and in from a file or a link
    backup.ts           Export all: every screen, group, widget, command, theme, connection, sync, collection, data and conversation as one zip (no secrets), and bringing one back
    zip.ts              the small zip writer and reader it uses
    leaks.ts            what never goes in a mine.json: tokens, and the home folder (written as ~)
    data-store.ts       local collections of JSON documents
    terminal.ts         the terminal drawer's shells: finds them, runs each in a pseudo-terminal (node-pty), opens a folder in Rio or Windows Terminal
    approvals.ts        what the person has OKed, signed with a keychain key
    mcp/                the MCP server agents use: theme, folder, commands, widgets, data; bridge.ts serves it to agents on other computers
  preload/index.ts      the only bridge: window.mine (typed by src/shared/ipc.ts)
  shared/               IPC contract, theme, decisions, commands and widgets types
  renderer/             React UI
    src/App.tsx         onboarding, routing, and mine's own features as commands
    src/lib/abilities.ts  how a feature registers its command
    src/components/     Conversation, CommandView (files, table, list, markdown, html, widget), Approval, …
                        WidgetFrame, ScreenGrid, Marketplace, ChatDock (the conversation over a screen), ScreenSwitcher,
                        Connections (the checklists, the empty screen that asks about your day, the tools shelf)
```

## Abilities: commands, widgets, data

mine is built to be extended at runtime, by the person or by their agent, with no rebuild. There are three building blocks:

- **Commands** are instant actions. A fast System One model (the decisions provider) picks the command from what was said, along with any choice parameters. mine then runs it directly, with no agent involved. A command can show a view in the conversation.
  - **mine's own features** are registered in `App.tsx` through `useAppCommands`.
  - **The person's commands** are `.js` files in `%APPDATA%/mine/commands`. They run in a utility process with a `mine` API (see `COMMAND_GUIDE` in `src/shared/commands.ts`).
- **Widgets** are HTML/CSS/JS cards. mine ships its own in `resources/widgets/` (clock, to-dos, note, focus timer, habits, countdowns), and the person's live in `%APPDATA%/mine/widgets/<name>/`. Each runs in a sandboxed iframe with no network. It reaches mine only through `window.mine`, and only the data collections it declares (see `WIDGET_GUIDE` in `src/shared/widgets.ts`). Every widget carries `mock.json`, sample data the marketplace runs it on, in memory, so trying one never touches real data.
- **MCP Apps** ([the standard](https://modelcontextprotocol.io/extensions/apps)) are widgets too. mine tells MCP servers it shows apps (`io.modelcontextprotocol/ui`), and `connection_tools` marks a tool that names a `ui://` page. `save_app_widget` fetches that page through the person's connection and writes it in as one of their widgets, with `app` in widget.json (server, tool, args, resource) and a made-up `toolResult` in mock.json. It's approved, placed, previewed and exported like any widget. Its page is served as it is, under the same offline policy, with no `window.mine`: `lib/mcpAppHost.ts` speaks the Apps protocol to it instead (`ui/initialize` with mine's theme as the standard style variables, then the tool's input and result, and its own `tools/call`, `ui/open-link` and `ui/message`). Every tool call goes to main (`connections:app-call`), which checks the widget is approved, uses the connection on that screen that reaches the same server, lets a view call only tools open to apps, and asks the person before anything that isn't read-only (the card names the widget as asking). A view's `ui/open-link` opens https links to its own server's site (an app at mcp.excalidraw.com may open excalidraw.com), or wherever any widget may. It's the one kind of widget that may reach the network, and only the sites its page declares in `_meta.ui.csp` (`resourceDomains` for scripts, styles, fonts and images; `connectDomains` for fetch): they're kept in widget.json as `app.sites`, so they're part of what the person approves, the approval card names them, and the page is served with a policy that opens to those https origins and nothing else (`appCsp` in `shared/mcp-apps.ts`). Frames and base addresses stay closed.
- **Screens** are blank pages on a 12-column grid. The person puts widgets on them and drags, resizes and arranges them. When a screen shows, the conversation steps aside into a panel down the right side, which the screen makes room for and whose left edge drags to resize it, or a button in the corner (Ctrl+J toggles it), and the change morphs with the View Transitions API. The button and the panel are one shape: the orb grows into the panel and shrinks back (`lib/orbMorph.ts`). Esc stops the agent if it's working, and otherwise steps the conversation down, full screen to window to the orb. Every keyboard shortcut lives in `lib/shortcuts.ts`, which both the key handler and Settings' Shortcuts section read (Ctrl+N new conversation, Ctrl+Shift+T the latest one, Ctrl+1 to 9 for screens, Ctrl+/ for the list; ⌘ on a Mac). Back and forward in the title bar go through where the person's been (screens, a screen's settings, the marketplace's tabs, Settings), like a browser: Alt+← and Alt+→, ⌘[ and ⌘] on a Mac, a mouse's side buttons, or `go-back` and `go-forward`. A deleted screen is skipped. Each screen has its own settings (`screen-settings`, from the sliders beside it in the screen list): its name, and a working folder and a theme that mine switches to whenever the screen opens (`set-screen-folder`, `set-screen-theme`). Without one set, opening the screen leaves that as it is. Every connection shows a logo, so the person can tell which service they're trusting: mine's own services ship theirs in `resources/services/logos`, and an agent designing one gives `logo` (the image's address or the service's website), which main fetches once and keeps with it (`main/connections/logo.ts`). On a tools page each connection is a row that opens, with a green tick once it's connected. Connections belong to screens too: each screen shows only its own, its widgets only get what they sync, and agents only see and use the ones on the screen in view. Connecting Jira on a second screen makes a second connection with its own sign-in, so two screens can be two companies' accounts. A connection can also be shared with another screen (`use-connection-here`, or the screen's settings), and taking it off a screen leaves it connected on the others.
- **The marketplace** has two shelves. Widgets: every widget, mine's own and the person's, live on its sample data, with a way to add each to a screen. Themes: mine's own in `resources/themes/` (Bloom, Harbour, Kōwhai, Graphite, Moss, Dusk) and the person's in `%APPDATA%/mine/themes/`, each previewed as a small mock of mine in light and dark. Applying one goes through the theme history, so it can be undone. The look on screen can be kept as a theme, and agents can add one with `save_theme`.
- **Data** is `%APPDATA%/mine/data/<collection>.json`. Commands, widgets and agents share it, and widgets update live when it changes.
- **Connections** join the tools the person uses every day (Jira, Linear, GitHub, their calendar, Slack) to mine. See below.
- **Collections** (the marketplace's Collections tab) gather the person's screens, widgets, themes and connections so they move as one JSON file. Not to be confused with the data collections above. The file carries a screen's layout, the person's own widgets with all their files, their themes, and each connection's way to connect and its sources. It never carries tokens, typed-in values, approvals or data. The file is an open format, mine.json (spec in `../spec/mine-json.md`, JSON Schema served from `../landing/public/schema/v1/mine.json`), made to be published: on someone's site (`example.com/mine.json`) or in a team's repo as its standard setup. So before it's written, mine shows the person what goes in, reads every word of it for tokens (`src/main/leaks.ts`) and refuses if it finds one, and writes a program's home-folder paths as `~`. Saving a connection refuses a token typed straight into its headers or addresses, since those travel in the file. Importing takes a file or a link: a full address, or a site alone, which looks for `/mine.json` then `/.well-known/mine.json`, https only. A screen's theme travels with it when the theme is in the collection too. Its folder never does, since that's a path on one computer. Importing writes the widgets in unapproved and the sources as waiting for the person's OK, and connections start at their checklist. Deleting a collection can delete what's in it too, if the person ticks that.
- **The terminal** is a drawer that slides up over the stage, beside the conversation rather than part of it (`components/Terminal.tsx`, `main/terminal.ts`). Ctrl+` shows and hides it, Ctrl+Shift+` opens a tab, and so do the title bar's terminal button, the explorer's "Open a terminal here" and commands (`open-terminal`, `new-terminal-tab`, `default-terminal-shell`…). Each tab is a shell mine found: PowerShell, Git Bash, Command Prompt, each WSL distribution, zsh or bash, and the person's other computers over ssh (only hosts they already trusted). It opens in the working folder and keeps running while the drawer is hidden. xterm.js draws it on the GPU, with the colours of the live theme: the code background and text, the accent as the cursor, and 16 colours checked against the background (`lib/terminalTheme.ts`). Rio and Windows Terminal are apps of their own, so the menu opens the folder in them rather than inside mine. Only the person's keystrokes reach a shell: commands open and close it, and nothing (command, MCP tool or pipe) writes to one.
- **Deleting anything** asks first, in one dialog (`src/renderer/src/components/ConfirmDialog.tsx`). A delete command an agent runs waits on the same click, and gives up as a no after 14 seconds, before the agent's call times out.

## Jobs

Long, multi-step work ("finish these three tickets one at a time") is a job (`main/jobs.ts`, types in `shared/jobs.ts`), owned by mine's main process rather than the conversation that started it. A conversation's agent starts one with `job_start` (a brief, the items in order, and optionally resources it holds and cleanup commands), and steers it with `job_control`; the person does the same with `pause-job`, `resume-job`, `cancel-job`, `retry-job-item`, `skip-job-item`, or the Jobs widget's buttons.

- **On disk.** Each job is `jobs/<id>.json` in the user data folder, with an append-only `jobs/<id>.log`. Agents' file tools are kept out of it (`harness/guard.ts`); they read it through `jobs_status`.
- **A worker per item**, started like a conversation's agent (same tools, permissions and screen) but told it's a worker (`WORKER_GUIDE`). It reports through mine's MCP tools, tied to its run: `job_checkpoint` at each step boundary (step, done, next, refs like branch and PR), `job_item` when the item is done, failed (blocked, with why) or waiting on a person, and `job_log`. Then mine starts the next item itself. Jobs need Claude Code as the agent for now, since that's the one with mine's tools here.
- **Restarts.** A worker that ends without reporting, or dies, is restarted from the item's last checkpoint with a resume prompt (brief, checkpoint, recent log, why the last one stopped), backing off 5, 10, 20 seconds. Three crashes in 15 minutes stall the job and notify the person instead.
- **The watchdog** looks every minute. A worker not heard from (any event or job tool call) for `job-watchdog` minutes (default 10) is checked: if its process is gone it's restarted from the checkpoint; if it's there it's left alone but shown as quiet. "Running" is only ever shown, or told to an agent, with a recent heartbeat, and a worker waiting on the person's answer is waiting, not quiet.
- **The queue.** `set-job-concurrency` heavy jobs run at once (default 1); the rest queue. A job's `resources` ("docker:shop", "port:3000") are held while it runs and through its cleanup, so a job needing one waits. Cleanup commands run without a shell, each after the person's OK, like an agent's own shell command.
- **Restarts of mine.** Quitting stops workers without counting it as a crash. On the next start, running jobs carry on from their checkpoints, or wait paused (`jobs-after-restart`). Paused and cancelled jobs never resume by themselves.
- **Seeing it.** The Jobs widget (`resources/widgets/jobs`) reads the `jobs` collection, which the engine rewrites whenever anything changes. Desktop notifications say when a job stalls, fails, needs the person or finishes, and clicking one shows the jobs. Each run of a conversation's agent is told every job's real state and what happened since an agent last looked.

## Computers

Agents can work on another computer: a machine at home, a friend's, or a small Linux box in the cloud. Settings, Computers (`add-computer`) takes an SSH address: `user@host`, a host, or a `Host` from `~/.ssh/config`, and a port if it isn't 22. The folder bar's menu (or `switch-computer`) moves the agents there and back. Each computer remembers the last folder used on it.

- **mine uses the OpenSSH already on the computer** (built into Windows 10 and later, macOS and Linux) and keeps no passwords or keys. The person's keys, ssh-agent and `~/.ssh/config` (aliases, ProxyJump, Tailscale) sign in, exactly as `ssh` in a terminal does. It runs in `BatchMode`, so it never stops to ask for anything. If `ssh <address>` works in a terminal without a prompt, it works in mine.
- **Host keys.** The first time, mine reads the key the computer shows (into a file of its own, trusting nothing) and shows its fingerprint. Only the person's click on Trust adds it to their known_hosts, and only if the key is still the same one. A changed key is refused with an explanation, never offered for trust.
- **A folder there is a location**, `ssh://<computer>/<path>`, e.g. `ssh://devbox/home/tino/code`. It goes wherever a folder goes (settings, a screen's folder, a saved conversation, a permission rule), so the computer travels with it. The window shows it as `devbox:~/code`.
- **Agents run there, on their own** (`main/remote/detached.ts`), so the person can start something and close the laptop. mine writes the prompt, the agent's settings and a tiny runner into `~/.mine/runs/<run>/` (mode 700, files 600) through the computer's shell, and starts the runner detached (`setsid`, `nohup`). The agent's output goes to `out` in its own stream format, and `exit` appears when it ends. Every value is single-quoted, and the prompt is never on a command line. mine follows `out` over its own ssh connection from a byte offset, and the same parsers read it.
  - **Out of reach** (the laptop sleeps, the network drops, ssh's keepalive gives up after about a minute): the reply says so, the agent carries on there, and mine tries again with backoff. Waking the computer (`powerMonitor` resume or unlock) tries straight away. It carries on from the exact byte it had reached.
  - **mine quits or restarts**: quitting only stops following. Which runs are out there, and how far each was read, is kept in `remote-runs.json` (each run's token for mine's tools is encrypted with the other secrets). On the next start the window reopens each run's conversation, reads the run again from the start so the reply is rebuilt exactly, and carries on following. A run that finished meanwhile shows as finished. Once a run's end has been read, its folder there is removed.
  - **Stop** ends the run's process group there, and the follower reads how it ended. Pressed while out of reach, it's done once the computer is back. Stopping one command finds it in that computer's process list.
  - **Keep going on your own** (`keep-going-alone`, or the button under a running reply, Claude Code only): what needs a yes is allowed without asking, so a task doesn't stall while the laptop is closed. It works without mine: Claude Code is started there with a `PreToolUse` hook that allows a tool call only while the run's `alone` file is there, so turning it off ("Ask me again") takes effect at once. Without it, asks go to mine as usual, and while mine is out of reach they're turned down and the agent carries on. Only the person can turn it on. The command refuses agents, since it's a blanket yes.
- **mine's tools reach back** (`main/mcp/bridge.ts`). An agent there can't start mine's MCP server, so mine serves the same server over MCP's Streamable HTTP, on this computer's loopback only. The follower's ssh connection forwards a fixed port on the other computer's loopback to it (`-R`), and mine starts following before it starts the agent, so the tools are there from its first call. While mine is out of reach they aren't, and they're back once it reconnects. Each run has its own token, in a config file only the agent's user can read, which is deleted when the run ends. Behind the bridge is the same server local agents use, started with the run's id, so permissions, approvals, data and connections work as they do here. If that computer's SSH server doesn't allow port forwarding, the run goes ahead without mine's tools and says so. Without the permission tool, Claude Code turns down anything that needs asking. Claude Code gets the bridge; other agents run there without mine's tools.
- **Quick calls** (finding agents, the explorer, checking folders) share one long-lived shell per computer (`main/remote/ssh.ts`). Each request runs in a subshell, and its output comes back base64-encoded between markers. The explorer lists, previews and saves files there the same way it does here, with GNU or BSD `stat`. A save writes into the file, so its owner and permissions stay, and refuses if the file changed since it was opened.
- **A computer's kit** (`main/remote/kit.ts`, in Settings, Computers, under each computer; `add-to-kit`, `set-kit-mode`, `remove-from-kit`) is what an agent there reaches by itself, so "build the feature, then update the Jira ticket" finishes with the laptop shut. The person adds each of their connected tools to it with a click:
  - A tool that signs in gets **a sign-in of that computer's own**: mine runs the same browser sign-in again, and the tokens go to that computer, not into mine's store. The service sees a separate grant, so it can be revoked on its own, and a refresh token rotating there never breaks this computer's connection.
  - Details the person pasted (an API token) can't be signed in twice, so they're copied there, because the person chose to.
  - The GitHub CLI signed in here: its token is copied for `gh`, and for `git push` over https through a credential helper set in the run's environment. SSH private keys never leave this computer.
  - Claude Code's own sign-in for that computer: the person runs `claude setup-token` here and pastes it in. Runs there get it as `CLAUDE_CODE_OAUTH_TOKEN`.
  - There, it all lives in `~/.mine/kit/` (700, files 600), never on a command line. Each run's MCP config adds the kit's services' own MCP servers, with a `headersHelper` (`auth.sh`) that hands Claude Code the Authorization header and refreshes the sign-in there with `curl` when it runs out (Claude Code runs it when it connects and again after a 401). The agent is told what its kit holds.
  - Each tool is **read only** or **read and change** for a run going on its own. mine notes which of its tools only read (the MCP `readOnlyHint`), and the run's hook (`HOOK_SH`) turns down the rest for a read-only tool while the person's away, telling the agent to leave it and report. With the person there, a change through a kit tool asks them, and "allow all in this folder" never covers it. git and `gh` can't be held to reading, so GitHub is read and change.
  - Taking a tool out deletes it there. Revoking the grant at the service is the person's to do in its connected apps.
- **What stays here:** data, widgets, themes, voice, approvals, and this computer's own connections and tokens. Agents there are told where they are.
- If the computer in use doesn't answer when mine starts, or has no agents, mine carries on with this computer's last folder and says so.
- The other computer needs Linux or macOS (a POSIX `sh`) and an agent installed there. mine finds agents on its login shell's PATH and the usual install folders.

`MINE_SSH_CONFIG` points every ssh mine runs at another config file, so tests never touch the person's own.

## Connections

An empty screen asks the person what they do day to day and which tools their team uses. That goes to their agent, which puts each tool on a checklist (`suggest_connection`), offers widgets, and, once a tool is connected, sets up a source that keeps its data flowing into a collection.

- **The catalogue** is `resources/services/*.json`: 19 services, each with its real logo (`resources/services/logos`, where `NOTICE.md` says where each came from), the ways it can connect, best first, exact steps and ready-made sources. An agent can design a connection for anything else, as long as it names the hosts the person's details may go to and the steps to take.
- **Ways to connect**, in the order mine prefers them:
  - **Sign in (OAuth) to the service's remote MCP server.** mine discovers the server's authorisation server (RFC 9728 and 8414) and gets a client id with no one registering mine by hand: a pre-registered client if there is one, else mine's client ID metadata document (`https://mine.computer/oauth/client.json`, published from `landing/public/oauth/client.json`; used only once it's live and matches), else dynamic client registration. Then PKCE, a loopback redirect on `127.0.0.1:47823`, the `resource` parameter, the `iss` check, and refresh. Atlassian, Linear, Notion, Sentry, Figma, Canva, Stripe, Intercom, monday.com, ClickUp and Zapier work like this today.
  - **Sign in to a service that only lets registered apps in** (GitHub, Slack, Asana, HubSpot, Google, Microsoft). Those need mine registered with each, and the client id in `oauth-clients.json` (a file of that name in the user data folder adds to it and can hold a secret). Until then the checklist offers the next way.
  - **A token or secret address the person pastes**, sent only to the hosts the connection names, e.g. a Jira API token or a calendar's secret ICS address.
  - **Programs already signed in on this computer** (`gh`, `az`, `aws`, `kubectl`): a `local` connection with no credentials. Its sources run a command, `{ command, args, cwd?, format }`, found on PATH and started directly with an argument list, never through a shell (npm's `.cmd` shims run through node; other batch scripts are refused). Each run gets 30 seconds and 8 MB of output. `format` is `json` (several JSON values in a row, as a paginated CLI prints, are read as pages), `jsonl` or `lines`. The approval card shows the exact command line and every argument, and any change needs approving again. An agent's test run (`connection_call`) asks the person first, like its own shell commands.
- **Secrets** (tokens, secret fields) are encrypted with the OS keychain (`secrets.ts`), stay in the main process, and never reach the window or an agent.
- **Sources** pull from a connection on a schedule into a collection (`data.sync` replaces just that source's documents, keeping fields changed locally, like a message marked read). mine's own Work, Agenda and Messages widgets show the standard collections `work`, `agenda` and `messages`, so a source that fills one needs nothing more. A source an agent makes waits for the person's Approve click, like a command or widget.
- **Agents** read through mine (`connection_tools`, `connection_call`). A tool that might change something in the person's account asks them first, and "allow all in this folder" never covers it.
- **File uploads.** A change through a web API connection can carry `files` instead of a JSON `body` (Jira attachments). mine checks each one before asking (a regular file, a full path, an allowed type, under the connection's caps, never inside mine's own folder), then streams it from disk as multipart/form-data, so an agent never handles the bytes or the token. A caller may add only the extra headers its connection allows (`uploads.headers` on the way, plus `X-Atlassian-Token` for Atlassian hosts); `send()` drops any caller header that would change who's asking. With a vault, the same body goes to the vault's `/call/upload` (`../spec/mine-vault.md`), which streams it on; mine checks the vault says it can (`upload` in its features) before asking the person.
- **Standing approvals** (`main/connections/grants.ts`): on the ask card for a POST, PUT or PATCH, the person can OK that kind of call (connection, verb, and the path with ids as `*`) until revoked, or for the job asking. A job can ask for the ones it needs up front (`job_start` `approvals`), on one card before it starts. Calls that fit run without asking and are logged; Settings' Standing approvals lists them with that log, and `revoke-standing-approval` takes one back. Each is signed like any approval, deletes are never covered, and only a click on an ask card makes one.
- **Widgets** can open links with `mine.open(url)`, but only to the person's own services.

How a request is handled: the person speaks or types. The decisions model picks a command or widget, or answers "agent". Choices that depend on the moment, like subfolders, take one more quick call. Anything that isn't clearly a command goes to the agent, the System Two model.

Approval: nothing an agent writes runs until the person approves it in mine. Approvals are content hashes, signed with a key kept in the OS keychain, so any edit needs approving again.

**Rule for new features:** anything the person can do in mine must also be a command. Add it to `appCommands` in `App.tsx`, next to the feature, with a plain description, 3-4 example phrasings, and fixed-choice params. That makes it sayable and runnable by agents (`run_command`). Approving things is the one exception: it must stay a click.

`MINE_USER_DATA` points mine at another data folder, so tests never touch the real one.

Speech runs on this computer. Tap the mic (or Space) to talk, or turn on Always listening (`hands-free`): the mic stays on, Silero VAD finds where the person starts and stops talking, and each stretch goes to the speech model and then through the same routing as anything typed. Settings, Voice chooses the model (`choose-speech-model`), each a pinned sherpa-onnx export on Hugging Face (`src/main/speech/model.ts`): streaming ones (Nemotron 3.5, Kroko) write the words as they're said, the others (Parakeet, Cohere Transcribe) once the person stops. Space or the mic pauses it. Prompts go to whichever harness you picked, running in the working folder. The working folder sits in the middle of the title bar, like an address bar. Click it to choose another, browse its files or copy its path (`copy-folder`). Both are in Settings (`open-settings`, Ctrl+,), along with instant commands, voice, the look, connected tools and what agents can do without asking.
