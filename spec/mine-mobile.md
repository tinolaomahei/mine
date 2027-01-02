# mine on a phone

Version 1 · Draft

mine on a phone is an app you install once. What's in it is made later, by your agent, from what you ask for: a button that turns the lights on, a pad of five, a list you tick off in the supermarket. Each is a page. A page appears on the phone as soon as it's made, with nothing to rebuild, reinstall or wait for.

Three things make that work, and each is useful without the others:

- **Pages** are data. A page is a tree of ready-made parts, drawn by the phone with native controls. There's no code in one, so there's nothing to approve.
- **Events** join everything. A page, a widget, a command, an agent and a reaction can all send them and hear them, and they make the names up as they need them.
- **The link** joins the phone and the computer, over the local network, with no server in between.

The parts of a page, its actions and the `{{ }}` language are described for agents in `MOBILE_GUIDE` (`desktop/src/shared/mobile.ts`), which is built from the same tables that check a page, so it can't fall behind.

A part can move without being a special part. Any of them takes `scale`, `scaleX`, `scaleY`, `moveX`, `moveY`, `turn` and `opacity`, each a `{{ }}`, and a `{{ }}` can read `clock`, the seconds since the page opened. A meter, a spinner, a countdown or a chart that breathes is a page's data, so none of them is in the app. Keep it that way: when a page needs something new, add the general thing it's made of, not the thing itself.

A box can answer as the finger lands (`press`, with `lit` as its fill while held) as well as when it lifts (`tap`), and a page can have the whole screen (`full`).

## What it promises

1. **Nothing listens until you say so.** The link is off until the person turns it on in Settings, Phone, or by asking.
2. **A phone gets in by your click.** The first time, both screens show the same six digits and the person clicks Connect on the computer. No agent, command or tool can do it.
3. **A phone sees what its pages use.** It reads and changes only the collections its pages list, and the pictures those collections keep.
4. **A phone can't run anything.** It sends events. What an event does is a reaction's job, and a reaction that runs a command, calls a service or speaks to the agent does nothing until the person approves exactly those steps, and again after any change.
5. **What it sends waits for you.** A picture or file shared to mine from the phone shows on a card on the computer. No agent sees it until the person puts it on a message.
6. **A page opens full.** Pages and their data are kept on the phone, so they show at once, connected or not. Changes made while apart are sent when it's back.

## Events

An event is `{ id, name, data, from, at }`. A name is lowercase words joined with dots (`lights.toggle`). A listener takes one name, or everything under a prefix (`lights.*`).

| Who | Sends with | Hears with |
| --- | --- | --- |
| A phone page | the `emit` action | the page's `on` |
| A widget | `mine.events.emit` | `mine.events.on` (both only for what its `widget.json` lists in `events`) |
| A command | `mine.events.emit` | a reaction that runs it |
| An agent | the `emit_event` tool | a reaction's `ask` step |
| A reaction | an `emit` step | its `on` |

When a reaction finishes, the phone that set it off gets `<name>.done` with `{ ok, result, error, reaction }`.

These aren't mine's usage events (`desktop/src/shared/events.ts`), which are about how mine is used and go nowhere unless the person shares them.

## The link

One TCP port, 47610, or any free one if that's taken. Discovery is UDP on 47610: the phone broadcasts `{"mine":"find","v":1}` and each computer with the link on answers `{"mine":"here","v":1,"id","name","port","os"}`. Everything in that answer is only a hint; the handshake is what proves who's there.

Every frame is a four-byte big-endian length and that many bytes.

### The handshake

Both sides have a lasting P-256 key, and make a fresh one for each connection. Keys are uncompressed points, and everything binary is base64.

1. Phone: `{ "v": 1, "commit" }`, where commit is SHA-256 of its fresh key, lasting key and a 16-byte nonce, joined.
2. Computer: `{ "v": 1, "id", "name", "app", "fresh", "key", "nonce" }`.
3. Phone: `{ "fresh", "key", "nonce" }`. The computer checks them against the commit.

The secret is three ECDH results joined: fresh with fresh, the computer's lasting key with the phone's fresh one, and the computer's fresh key with the phone's lasting one. HKDF-SHA256 makes 72 bytes from it, salted with SHA-256 of the three frames (each with its length in front) and labelled `mine phone link v1`: 32 for messages to the computer, 32 for messages to the phone, and 8 for the code (as a big-endian number, modulo a million).

Because the phone commits before it sees the computer's keys, someone in the middle gets one guess in a million at making both screens show the same code. A phone that's been let in isn't asked again: its lasting key is what's remembered, and the phone remembers the computer's.

After that every frame is AES-256-GCM, with a nonce that's four zero bytes and a 64-bit count of messages that way, so none can be changed, dropped, repeated or reordered.

### Messages

Each is JSON with a `t`. From the phone:

| `t` | Means |
| --- | --- |
| `hello` | who it is: `name`, `model` |
| `have` | what it already has: `pages` (name to hash) and `data` (collection to rev) |
| `event` | `id`, `name`, `data` |
| `change` | `id`, `op` (`put`, `patch`, `remove`), `collection`, and `doc`, or `doc_id` and `fields` |
| `file` | asks for a picture by its `src` |
| `send` | a piece of a file the person shared: `id`, `name`, `size`, where it starts (`at`) and its `bytes`. The next goes when this one's answered |
| `ping`, `leave` | still here; forget me |

From the computer:

| `t` | Means |
| --- | --- |
| `welcome`, `wait`, `no`, `forgotten` | let in; the person's being asked; not let in, and `why`; no longer let in |
| `theme` | mine's colours in `light` and `dark`, `radius` and `mode` |
| `data` | `collection` and `rev`, with `all` of it, or only what's `set` and `gone` |
| `pages` | those that changed in `set`, and the `names` of every one there is |
| `ready` | caught up |
| `event` | `name`, `data` |
| `ack` | an event or change was taken: `id`, `ok`, `error` |
| `open` | show this `page` |
| `sent` | how much of a file is here (`have`), and `done` or an `error` |
| `file`, `pong` | a picture, or why not; still here |

A file is 50 MB at most. One cut off by a dropped line starts again from its beginning, and one that's done is never kept twice.

When a phone comes back it first sends again whatever wasn't acknowledged, then `have`. The computer remembers the ids it has taken, so an event sent twice happens once. Data goes before pages, so a page never shows before what it's about.

An event means now. If the computer hasn't taken it in eight seconds it's dropped and the person is told, unless the page said `keep`. Changes to data are always kept.

## What version 1 doesn't do

The phone is connected while the app is open and for a minute after. Nothing wakes it when it's closed, so an event from the computer doesn't reach a closed phone. It works on a network the two share, not from elsewhere. Pages and reactions aren't in Export all yet.
