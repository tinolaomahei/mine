# mine sandbox

Version 0 · Sketch, for discussion

Some work is better done somewhere else. A client project with a clear spec can be handed to an agent that works ticket by ticket. That agent shouldn't run on your laptop, with your files, your sign-ins and your other clients' code within reach, and it shouldn't stop when you close the lid.

A sandbox is a small virtual machine made for one piece of work and thrown away afterwards. It starts from an image, boots in a second or two, has its own kernel, and holds nothing of yours that you didn't give it. That's a microVM: what Docker Sandboxes, Firecracker and the cloud sandbox services all run agents in now. mine treats a sandbox as one more computer it can work on, except that mine asks something to **make** it and, when the work is done, to **destroy** it.

mine doesn't decide what makes it. It could be Docker Sandboxes on this laptop, the same on a Linux box at home, a Firecracker service, a cloud, or something that doesn't exist yet. This document is the contract between mine and whatever makes sandboxes, so you can use any of them. mine ships a couple of providers as starting points, not requirements.

Working on something small, like mine itself, needs none of this. A job with no sandbox runs on this computer, as it does today.

## The pieces

- **Image**: what a sandbox starts as. A normal OCI image (what `docker build` makes), with the tools the project needs. The provider boots it as a microVM.
- **Provider**: what makes, reaches, lists and destroys sandboxes. "Docker Sandboxes here", "The box at home", "Work AWS account".
- **Template**: an image plus everything about one kind of work: which provider, how big, which repo, what to run first, which connections it may use, how long it may live, and how the work is shown to you at the end.
- **Sandbox**: one running microVM. While it lives, mine treats it as a computer, so everything that works on a computer works on it: running agents, detached runs, files, terminals.

## What a sandbox promises

1. **Made for one piece of work.** A sandbox boots fresh from its template's image, never from another sandbox's leftovers. What one job's agent did can't be seen by the next.
2. **A wall, not a fence.** Each sandbox is its own VM with its own kernel, not a container sharing this computer's. An agent that runs `docker` in there gets a Docker of the sandbox's own, never this computer's.
3. **Nothing of yours unless the template names it.** No files from this computer, no sign-ins, no tokens, except the repo and the connections its template lists, in the mode it lists (read or change).
4. **No secret lives there.** Calls to your services go through your [vault](mine-vault.md), with a pairing made for this sandbox alone, which stops working when the sandbox is destroyed or its time runs out.
5. **It ends.** Every sandbox has a time limit. A provider that can enforce it itself does, so a sandbox mine forgets about still goes. For one that can't (Docker Sandboxes on a computer), mine or the runner does, on its hourly look for strays.
6. **You can see all of them.** mine lists every sandbox it made, on every provider, with how long it's been up, and you can stop any of them by voice or with a click.
7. **Making one is the person's choice.** A sandbox costs money. An agent may start a job with a template the person has approved, but can't make a template, change one, or point one at a new provider without the person approving it, like any other ability an agent makes.

## Providers

A provider answers these verbs:

| Verb      | Takes                         | Answers |
|-----------|-------------------------------|---------|
| `create`  | the request (below)           | the sandbox (below), once it's booted and can run a command |
| `status`  | `{ "id" }`                    | the sandbox, with `state` |
| `list`    | `{ "owner" }`                 | `{ "sandboxes": [ … ] }`: every sandbox it made for this owner |
| `destroy` | `{ "id" }`                    | `{ "ok": true }`, also when it's already gone |
| `exec`    | `{ "id", "command", "args" }` | a running process: its stdin, stdout and stderr, and its exit code |
| `forward` | `{ "id", "port" }`            | `{ "url" }`: an address on this computer that reaches that port inside |
| `extend`  | `{ "id", "until" }`           | the sandbox, with its new `until` (optional) |

`exec` is how mine gets in. Everything mine does on a computer (start an agent, read its output from where it left off, write a file, list a folder) comes down to running a command and talking to it, so a provider that can run a command is all mine needs. A provider whose sandboxes run an SSH server can answer `ssh` instead (below), and mine uses its own SSH for everything, as it does for any computer.

`forward` is how you see the work: the app the agent built, running in the sandbox, opened in your browser on this computer (see *At the end*).

### The request

```json
{
  "owner": "mine-7f3k2",
  "sandbox": "sbx-2m9q",
  "image": "ghcr.io/you/agent-base:node22",
  "cpus": 2,
  "memory": "4g",
  "disk": "20g",
  "network": ["github.com", "registry.npmjs.org", "mine-vault.example.workers.dev"],
  "until": "2026-12-11T08:00:00Z",
  "labels": { "job": "j-41", "item": "OMC-1422" },
  "options": { "region": "syd1" }
}
```

- `owner` is this mine's own id, so `list` finds only its own, and two computers with mine on the same account don't destroy each other's.
- `sandbox` is the id mine chose. The provider tags the VM with it, so a sandbox can be found again after mine restarts, even when `create` never answered.
- `cpus`, `memory` and `disk` are what every microVM has. `options` is anything else a provider understands, passed on from the template without mine reading it.
- `network` is `"open"` or the hosts the sandbox may reach. A provider that can't enforce a list says so in its description, and mine won't use it for a template that has one. The vault's host is added for you.
- `until` is when the sandbox goes. A provider enforces it itself when it can (its own expiry, a timer in the VM), and says when it can't, so mine knows to.

### The sandbox

```json
{
  "id": "sbx-2m9q",
  "state": "ready",
  "until": "2026-12-11T08:00:00Z",
  "ssh": { "destination": "agent@127.0.0.1", "port": 52211, "hostKeys": ["SHA256:Zx1…"] },
  "cost": { "perHour": 0.03, "currency": "USD" },
  "console": "https://…"
}
```

- `state` is `creating`, `ready`, `stopped`, `stopping` or `gone`. A stopped sandbox keeps its files but not its processes, and the next `exec` wakes it.
- `ssh` is only there for providers that reach their sandboxes over SSH. `hostKeys` are the fingerprints its SSH server will show. mine trusts those and only those, rather than asking the person to check a fingerprint for a machine that's a minute old.
- `cost` and `console` are optional and only for showing.

### Two kinds

- **A command provider** is a program on this computer (or on the runner's): a script, a CLI wrapper, anything. mine runs it without a shell as `<command> <args…> <verb>`, writes the verb's JSON to its stdin, and reads one JSON object from its stdout. For `exec`, the program becomes the process: mine talks to its stdin and stdout directly. A non-zero exit is a failure, and its stderr is the message. This is how any tool with a CLI becomes a provider.

  ```json
  { "kind": "command", "name": "Docker Sandboxes here", "command": "node", "args": ["providers/docker-sandboxes.mjs"] }
  ```

- **A connection provider** is a connection mine already has (see [mine.json](mine-json.md)), whose calls go through the vault, so the service's token never sits on this computer. It names the call each verb makes, with `{{…}}` filled from the request. It suits sandbox services with plain token APIs. Its sandboxes are reached over `ssh`, or over the service's own exec endpoint if it has one.

### What mine ships

- **Docker Sandboxes here.** A command provider over Docker's own sandboxes, which boot each one as a microVM on this computer (macOS, Windows, or Linux with KVM). It's free and quick, Docker's network rules enforce `network`, and it's the one to try a template with. It stops when this computer does.
- **Docker Sandboxes over SSH.** The same provider, run on any Linux computer with KVM that mine reaches over SSH: a box at home, a bare-metal server, a VPS that allows nested virtualisation. mine runs the provider there through the SSH connection it already has, and `exec` and `forward` go through it too, so the sandboxes never need an address of their own. This is the one that keeps working with the laptop shut, and with the runner on the same box, the whole queue lives there.

Both are small enough to read in one sitting and copy.

#### Docker Sandboxes, as tested

Tried by hand on Windows 11 with `sbx` v0.56.0 (2026-12-11). Everything mine needs is there except a time limit and labels, and both are easy to cover.

| The contract | `sbx` | What happened |
|---|---|---|
| `create` | `sbx create --name <n> --no-input --cpus 2 -m 4g -p 127.0.0.1:<port>:<port> [-t <image>] shell` | 50s the first time (pulling the image), **5s** after that. No folder of this computer is mounted unless a path is given. |
| `exec` | `sbx exec [-i] <n> <command…>` | 0.5–1s the first time, 0.3s warm. stdin pipes in line by line and the exit code comes back, so mine's tools can run over it. |
| detached runs | `setsid nohup … &` through `exec` | Keeps running after `exec` returns. |
| `forward` | `-p` at create, or `sbx port publish <n> <host>:<port>` | A server on 3000 inside answered on `127.0.0.1:18099` here. |
| `list` / `status` | `sbx ls --json`, `sbx inspect <n> --json` | A plain JSON array, with state, ports, cpus and memory. |
| `destroy` | `sbx rm --force <n>` | 0.6s. Rules scoped to the sandbox go with it. |
| stopped for review | `sbx stop <n>`, woken by the next `exec` | Stopping takes 0.5s and waking 1.5s. It's a reboot: files (including `/tmp` and the clone) are kept, processes aren't, so `sandbox-open` starts the app again with the template's `run`. |
| `network` | `sbx policy allow network --sandbox <n> <hosts>` | Works per sandbox. A host no rule allows gets 403 straight away, never a hang, which suits a sandbox nobody's watching. |
| clone inside | `git clone` in `~/workspace` | Works (github.com is allowed by the `balanced` preset). |
| vault `through` | the agent's own `Authorization` header | Passes the HTTPS proxy untouched to hosts sbx holds no secret for, so a scoped pairing token reaches the vault as sent. |

What the provider has to make up for:

- **No time limit locally.** `--ttl` is for Docker's cloud only. The provider records `until` itself, and mine (or the runner) destroys the sandbox when it passes, on its hourly look for strays.
- **No labels.** A sandbox is found by name only, so the provider names it `mine-<owner>-<sandbox>` and `list` filters on that.
- **Its own proxy and secrets.** Every sandbox's HTTPS goes through sbx's proxy on this computer, which decrypts it to inject the secrets sbx holds (`sbx secret`). mine stores none there. Each sandbox also gets a stand-in `GH_TOKEN` (`gho_sbxproxyma…`) even with no secrets stored. mine sets its own git credential helper and clears `GH_TOKEN`, so nothing relies on sbx's.
- **A Docker sign-in, and a network policy, before the first sandbox.** `sbx login` is the person's, in the browser, once per computer. The global policy needs initialising once (`sbx policy init balanced`); mine then adds what each template needs per sandbox.
- **Its image.** The `shell` kit is Docker's hardened Debian with `git`, `docker`, `curl` and Python, but no Node or Claude Code. `mine-agent-base` starts from it and adds those. Firecracker services and clouds come later as providers anyone can write. Nothing in mine changes for them.

## Images

The image is where a project's world lives: the language, the database client, the browsers for its end-to-end tests. Anything that takes minutes to install belongs in the image, not in `setup`, because a sandbox is made for every ticket.

- mine needs only `sh` and `git` in it. It puts the agent in itself when the image doesn't have one, but an image that has it starts faster.
- mine ships a base image (`mine-agent-base`) with `git`, Node, Claude Code, Playwright's browsers and Docker inside, as a starting point. A project's image usually starts `FROM` it.
- An image can be anything the provider can pull: a public registry, a private one (its sign-in is a connection, through the vault), or one built on the provider's computer.

## Templates

A template says what one kind of work starts with. It lives in either of two places:

- **In mine**: the person's own templates, made by them or by an agent and approved like any ability.
- **In a project's `mine.json`**: a client repo brings its own, versioned with its code, so the image and setup change when the project does. The first time mine sees one, and whenever it changes, the person approves it for that repo. Until they do, mine uses the last version they approved. A project's template can't name a provider or grant itself connections: it says what the work needs (`image`, `setup`, the connections it asks for), and the person maps it onto a provider and grants connections when they approve it.

```json
{
  "id": "client-app",
  "name": "Client app, one ticket",
  "provider": "home-box",
  "image": "ghcr.io/client/app-agent:2026-12",
  "cpus": 4,
  "memory": "8g",
  "repo": { "url": "https://github.com/client/app", "branch": "main" },
  "setup": ["npm ci", "docker compose up -d db"],
  "run": { "command": "npm run dev", "port": 3000 },
  "connections": { "github": "change", "jira": "change", "sentry": "read" },
  "agent": "claude",
  "life": "4h",
  "review": "2d",
  "keep": "for-review",
  "network": ["github.com", "registry.npmjs.org", "*.client.com"]
}
```

- `setup` runs once, in the repo's folder, before any agent. If it fails, the sandbox fails before it's cost an agent anything.
- `run` is how to start the app, and the port it answers on, so mine can start it for you at the end and the agent can start it for its own tests.
- `connections` are the only connections the sandbox may call, and how: `read` or `change`.
- `life` is the longest it may work. `review` is how long a finished one may wait for you afterwards.
- `keep` is what happens when the work ends: `for-review` (keep it, stopped, until you've looked or `review` runs out), `on-fail` (keep only a failed one), or `never`.

## A sandbox's life

1. **Make.** mine asks the provider to `create` and waits until it can run a command there.
2. **Pair.** mine pairs the sandbox with the vault as a device of its own (see *Credentials*), limited to the template's connections and modes, and expiring when it does.
3. **Prepare.** mine clones the repo, runs `setup`, puts the agent in place, and writes `~/.mine/sandbox.json` (what it is, who it's for, when it ends).
4. **Work.** mine starts the agent there as a detached run, as it does on any computer. The agent reaches mine's job tools (or, with a runner, the runner's) through the provider's `exec` or SSH, so `job_checkpoint` and the rest work as they do locally.
5. **End.** The agent finishes, with its evidence (see *At the end*). mine revokes the vault pairing, and stops the sandbox for review or destroys it, as the template says.
6. **Strays.** Each time mine (or the runner) starts, and every hour while it runs, it asks every provider to `list`. A sandbox it doesn't know of, or one past its time, is destroyed, and the person is told what went and on which provider.

## Working without asking

A sandboxed agent doesn't stop to ask. It's been given a spec and everything the template says it needs, and it works to the end on that. A person isn't waiting on the other side.

- When it hits something the spec doesn't answer, it makes the most reasonable choice, writes it down as a **finding** (what came up, what it chose, why, and what the other choice would have been), and carries on.
- When it's truly blocked (a credential it wasn't given, a service that's down, a spec that contradicts itself), it stops the item at `waiting` with exactly what's needed, as workers do today. That's a failure of the template or the spec, not a question, and the finding says how to fix it for next time.
- Findings are answered later, by the person, at review. Answering one may mean a follow-up item, a change to the branch, or reverting the work. Nothing the agent did is merged until then.

## At the end

The item's end state is **ready for review**, never merged or shipped. What the agent leaves:

- **The branch and the PR**, pushed through a minted git token.
- **Evidence**: everything claimed is shown, not said. Each acceptance criterion maps to a recorded test (screenshots and a video of it running), and the PR carries them. The template's project decides what evidence looks like (Inugo's is a Playwright recording per AC); the sandbox just makes sure there's a browser and somewhere to keep it.
- **Findings**: the decisions it made that a person should check, at the top of the PR.
- **The sandbox, stopped**, with the app ready to run (`keep: "for-review"`).

Then the review is the person's:

1. mine shows the item as ready for review, with its PR, evidence and findings.
2. **Walk through it.** `sandbox-open` wakes the sandbox, starts the app with the template's `run`, and `forward`s its port, so the app the agent built opens in your browser on this computer, running exactly where it was built. A terminal there is one more command away. The walkthrough can be recorded as evidence too.
3. **Sign off, or not.** Signing off is the person's, in mine or on the PR. Answering a finding can add a follow-up item to the job, which starts from this sandbox's branch in a fresh one. Rejecting it closes the PR and reverts nothing, because nothing was merged.
4. When the review is done, or `review` runs out, the sandbox is destroyed. Everything that matters is already outside it: the branch, the PR, the evidence.

## Jobs

A job gets one new field, `sandbox`: a template id, and whether its items share one sandbox or each gets a fresh one.

```json
{ "sandbox": { "template": "client-app", "per": "item" } }
```

- With `per: "item"`, each item (each ticket) starts in a clean sandbox, and items can run at once without sharing a repo, a port or a database. mine's one-job-per-repo rule doesn't apply between sandboxes.
- With `per: "job"`, the items run one after another in the same sandbox, which is cheaper when they build on each other.
- A worker that dies is restarted in the same sandbox, from its last checkpoint. A sandbox that dies is made again, and the worker starts from its last checkpoint there. That's why checkpoints name refs (a branch, a PR) rather than files.
- An item with findings ends `done`, with its findings listed. One that couldn't finish ends `waiting` or `failed`, as today.

A job without `sandbox` runs on this computer, as today.

## The runner

A queue of tickets should get through overnight, so the job engine can't live only in mine on a laptop. A **runner** is mine's job engine on its own: the same engine as in mine (`jobs.ts`), as a headless program, on a computer that stays on.

- **Where it runs** is the person's choice. The runner is a protocol, and mine ships two:
  - **On any SSH computer** (first): a box at home, a small server. mine installs it there and keeps it updated, as it does an agent. With Docker Sandboxes over SSH, the runner and its sandboxes are the same box.
  - **Hosted** (later): a Deploy button like the vault's and the share's, always on with nothing to look after. It has no shell, so it can only use connection providers.
- **mine hands it the job.** When a job has a sandbox and the person has a runner, mine sends the job (brief, items, template) to the runner, and the runner owns it from then on: it makes the sandboxes, starts the workers, restarts them from their checkpoints, moves on to the next item and stops or destroys what's finished. mine on the laptop becomes a window onto it.
- **mine follows it.** mine connects to the runner when it can, reads each job's state and log from where it left off, and shows the jobs as it does today. Pause, resume, cancel, retry and skip go to the runner. With the laptop shut, nothing is lost.
- **Workers talk to the runner.** A worker's `job_checkpoint`, `job_item` and `job_log` go to the runner. Its calls to the person's services go through the vault, through the sandbox's own pairing. mine's other tools (data, widgets, screens) aren't there. A worker doesn't need them to do a ticket.
- **The runner holds no secrets either.** It's paired with the vault as a device of its own, which may make scoped pairings and mint tokens for the templates the person has approved, and nothing else.
- **It tells nobody anything.** It keeps what happened in each job's log, and mine tells the person when it next connects. Someone who wants a Slack message can route mine's job events like any other event, from mine.

The runner's protocol (start, status, control, log, over an authenticated connection) is for a document of its own, `mine-runner.md`.

Without a runner, a sandboxed job runs from mine on this computer: the agents carry on with the laptop shut, but the next item starts only when mine is back.

## Credentials

A sandbox is a paired vault device, with three additions to the [vault protocol](mine-vault.md):

- **Scoped pairing.** mine (or the runner) pairs on the sandbox's behalf, with the owner's standing approval for that template: `POST /pair/scoped` with `{ "name", "connections": { "github": "change" }, "until" }`. The vault answers with a token that can only call those connections, in those modes, until then. The owner approves the template once, in the vault, not each sandbox. It's revoked when the sandbox's work ends, and dropped at `until` regardless. Every call is logged with the sandbox's name.
- **`mint`, for git.** git needs a credential it holds itself. `POST /mint` with `{ "connection": "github", "kind": "git", "repos": ["client/app"], "for": "10m" }` returns a short-lived token: for GitHub, an installation token from a GitHub App the person owns, limited to those repos and to contents and pull requests, which GitHub expires within the hour. A git credential helper in the sandbox asks for a fresh one whenever git needs it, so a token is never written to disk. This changes the vault's first promise to "**secrets go in, never out; only short-lived tokens derived from them, limited to what a scoped pairing may do, come out**".
- **`through`, for the agent's model.** An agent can't wrap its model calls in `POST /call`, so the vault takes them as they are at `https://<vault>/through/<connection>/<path>`, with the scoped pairing's token as bearer, swaps in the real key (an API key, or the sign-in from `claude setup-token`), and streams the answer back. mine sets `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` in the sandbox to match. Each sandbox's model use is in the vault's log, which is where a cost per ticket comes from.

Without a vault, a sandbox can only get copies of keys, as any computer's kit does today. mine says plainly when it's doing that.

## In mine

As with every feature, each of these is a command:

- `sandboxes`: show what's running or waiting for review, on which provider, for which job, for how long, and roughly what it's cost.
- `sandbox-open <sandbox>`: wake it, start the app and open it in the browser; or a terminal there.
- `sandbox-stop <sandbox>` and `sandboxes-stop-all`.
- `sandbox-keep <sandbox>` and `sandbox-extend <sandbox>`.

There's also a Sandboxes widget for a screen, reading a `sandboxes` collection that mine keeps up to date, with each one's findings and a button to open it.

Providers and templates are abilities like widgets and commands. An agent can design one, and it doesn't run until the person approves it, and again after any change.

## Not covered

- **Sandboxes for conversations.** This covers jobs. "Talk to an agent in a fresh sandbox" is the same machinery behind a different button, and can come later.
- **Snapshots and warm starts.** Some microVMs can be snapshotted after `setup` and booted from there in milliseconds. That's a provider's business, behind `create`, and a good one will do it.

## Decided

- A sandbox is a microVM booted from an OCI image. mine gets in with `exec`, or SSH where a provider offers it.
- mine ships Docker Sandboxes, here and over SSH. Other providers are anyone's to write.
- Templates live in both places: the person's own in mine, and a project's in its `mine.json`, approved once per repo and again after each change.
- Agents don't ask. They make a reasonable choice, record it as a finding, and carry on. Findings are answered at review.
- An item ends at ready for review, with evidence for every claim. The sandbox is kept, stopped, so the person can run the app and walk through it before signing off.
- git gets short-lived tokens minted by the vault, from a GitHub App the person owns.
- The agent's model calls go through the vault (`through`), never a copied key.
- The job engine also runs on a runner, so a queue gets through with the laptop shut. An SSH runner ships first, a hosted one later. The runner tells nobody anything; mine catches up when it opens.
- Strays are destroyed, then the person is told.
