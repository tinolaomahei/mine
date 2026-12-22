# Contributing to mine

Thanks for taking a look. I started mine for myself, but I'd love help with it, whether that's a bug report, an idea, a fix or a whole new feature. This page covers how I'd like that to happen so nobody's work goes to waste.

By taking part you're agreeing to the [code of conduct](CODE_OF_CONDUCT.md). If you've found a security problem, please don't open an issue for it. [SECURITY.md](SECURITY.md) explains how to report it privately.

## Before you start

- **Small fixes** (typos, an obvious bug, a broken link) can go straight to a pull request.
- **Anything bigger** (a new feature, a change to how something behaves, a new dependency) please open an issue first so we can talk about it. I'd hate for you to spend a weekend on something I'd then have to say no to.
- Look through the [open issues](https://github.com/tinolaomahei/mine/issues) before filing a new one. Issues labelled `good first issue` are a decent place to start.

## Setting up

You'll need a recent Node (I'm on 24) and [pnpm](https://pnpm.io/installation), and Claude Code or Pi installed and signed in if you want the agent side working.

```
git clone https://github.com/tinolaomahei/mine.git
cd mine/desktop
pnpm install
pnpm run dev
```

The landing page lives in `landing/` and runs the same way, but with npm. [`desktop/README.md`](desktop/README.md) explains how the app fits together, and it's worth a read before you change anything in the main process.

## Making a change

1. Fork the repo and branch off `main`. Name the branch after what it does, like `fix/explorer-tab-close` or `feat/linear-connection`.
2. Keep each pull request to one change. Two unrelated fixes are easier to review as two PRs.
3. Every feature in mine is also a command, so if you add something people can click, register it in `appCommands` too. That way it can be said out loud and run by an agent.
4. Match the code around you. The files are hand-formatted, so please don't run a formatter across files you haven't otherwise touched. It turns a ten line change into a thousand line diff.
5. Run the same checks CI does before you push:

   ```
   cd desktop
   pnpm run typecheck
   pnpm run dist:dir
   pnpm run smoke
   ```

   And for the landing page, `npm run lint` and `npm run build` from `landing/`.

### Commit messages

Write them in the imperative, the way the existing history reads: "Add usage events with PostHog", "Fix the explorer losing its tabs". Keep the first line under about 72 characters and add a body if the why isn't obvious. I squash-merge PRs, so the PR title becomes the commit on `main`. Make it read the same way.

## Opening a pull request

Open it against `main` and fill in the template. Open it as a draft if it isn't finished yet, that's fine and I'm happy to give early feedback.

### Evidence is required

mine is a desktop app, and most changes are something you can see or hear. Reading a diff only tells me half the story, so **every pull request needs evidence that shows the problem and how your change fixes it.** Any of these work:

- **A video or GIF** of the before and after. This is the best option for anything to do with interaction, voice, animation or timing.
- **Screenshots** of the before and after, side by side if you can.
- **A diagram** for changes you can't see on screen, like the main process, data flow, connections or the build. A Mermaid block in the PR description is perfect, GitHub draws it for you.

You can drag images and videos straight into the PR description on GitHub and it'll upload them for you. Please trim anything private out of your screenshots first, like tokens, emails or the contents of your own folders.

A check called `PR evidence` looks for at least one image, video or Mermaid diagram in the Evidence section of the description, and the PR can't merge until it passes. It runs again whenever you edit the description. If your change genuinely has nothing to show (a dependency bump, a CI tweak), say why in the Evidence section and I can waive it with the `evidence-waived` label.

### What I look at in review

- Does it do what the PR says, and does the evidence show that?
- Is it the smallest change that solves the problem?
- Does it hold up on Windows? That's where I run it, so if you've tested on macOS or Linux, please say so in the PR.
- Anything that touches tokens, connections, the agent's permissions or what runs without approval gets a closer look.

I'll try to reply within a week. It's just me, so sometimes it'll take longer, sorry in advance. If I ask for changes, push them to the same branch and the PR updates itself.

## Reporting bugs and asking for features

Use the [issue forms](https://github.com/tinolaomahei/mine/issues/new/choose). For bugs, a screenshot or a short recording helps a lot, and so does knowing which version you're on and your OS.

## Licence

mine is MIT licensed. By contributing you're agreeing that your work is released under the same [licence](LICENSE).
