<!--
Thanks for the PR! Please fill in each section. CONTRIBUTING.md has the details.
The "PR evidence" check needs at least one image, video, GIF or Mermaid diagram in the Evidence section.
-->

## What this changes

<!-- One or two sentences. What's different for someone using mine after this merges? -->

## Why

<!-- The problem this solves. Link the issue if there is one, e.g. Closes #123 -->

## Evidence

<!--
Show the problem, and show it fixed. Pick whichever fits:
- A video or GIF of before and after (best for anything interactive)
- Before and after screenshots
- A diagram for changes you can't see, e.g.

```mermaid
flowchart LR
  A[Before: request refused] --> B[Connection marked offline]
  C[After: request refused] --> D[Re-run the connection check] --> E[Stays connected]
```

Drag files straight into this box to upload them. Trim anything private out first.
-->

**Before:**

**After:**

## How I tested it

<!-- What you ran and clicked. Which OS? -->

- [ ] Windows
- [ ] macOS
- [ ] Linux

## Checklist

- [ ] I've read [CONTRIBUTING.md](../CONTRIBUTING.md)
- [ ] `pnpm run typecheck` passes in `desktop/` (and `pnpm run lint` in `landing/` if I touched it)
- [ ] New features are registered as commands in `appCommands`
- [ ] I haven't reformatted files I didn't otherwise change
- [ ] The evidence above shows the problem and the fix
