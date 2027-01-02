<p align="center">
  <img src="assets/banner.png" alt="mine vault: keeps the keys to your tools off your computer, where your agents can't reach them" width="100%" />
</p>

# mine vault

An agent on your computer runs as you. Anything mine keeps on that computer, encrypted or not, an agent can get at. So the only safe place for your tokens and keys is somewhere else.

The vault is that somewhere else. It's a small Cloudflare Worker you deploy to your own account. mine sends it requests with blanks where the secrets go. The vault fills them in, checks the request against rules only you can change, sends it on and passes back the answer. After a secret goes in, nothing on your computer sees it again: not mine, not an agent, and not you.

<p align="center">
  <img src="assets/how.png" alt="How the vault works: mine sends a request with a {{token}} placeholder, the vault checks the computer and the host, fills in the secret and logs the call, and the service gets a normal signed-in request" width="100%" />
</p>

## Deploy it

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tinolaomahei/mine/tree/main/vault)

The button copies this folder into a repo of your own and deploys it to your Cloudflare account. Its database is made for you, so you don't need to set anything up first. The free plan is plenty.

When it asks for values:

- **`VAULT_NAME`**: what mine calls the vault, like *Tino's vault*.
- **`VAULT_KEY`**: leave it as it is. The vault's first page makes you a key and shows you where to paste it.

## Make it yours

1. **Set the key.** Open the vault's address (something like `mine-vault.you.workers.dev`). It shows a new key. Copy it somewhere safe, like your password manager. Then in Cloudflare, under **Workers & Pages**, open the Worker and go to **Settings → Variables and Secrets**. Set `VAULT_KEY` to the key as a secret, and deploy.
2. **Make a passkey.** Reload the page, paste the key, and make a passkey. From then on, only that passkey can sign in.
3. **Pair mine.** In mine, open **Settings → Secrets**, enter the vault's address and click **Pair**. The vault shows six letters. Check they match the ones in mine, then approve.

From then on, connections you set up in mine keep their secrets in the vault. You type tokens into the vault's own page, never into mine.

## What it promises

- **Secrets go in, never out.** No page or endpoint gives a secret back, in whole or in part.
- **Each connection's hosts are pinned.** A secret only ever goes to the hosts its connection named, over https. A request can't add hosts. Only you can, signed in with your passkey.
- **Only the connection's own address and sign-in headers are filled.** The path, query and body a computer sends go through untouched, so an agent can't write `{{token}}` into a note and read the token back.
- **Changes wait for you.** If mine asks to change where a connection's secrets go, nothing changes until you approve it in the vault.
- **Every call is logged** with when, which computer, which connection, where it went and what came back. Bodies and secrets are never logged.
- **You can remove a computer any time,** and it stops working straight away.

The full protocol is in [`spec/mine-vault.md`](../spec/mine-vault.md), so you can run a different vault if you'd rather. This one is a starting point, not a requirement.

## Keep files in it too

The vault can also hold files you add in mine, in a private R2 bucket. In your copy of this folder, uncomment `r2_buckets` in `wrangler.jsonc` and push. Cloudflare makes the bucket when it deploys, and there are no keys to set up. R2 has to be turned on in your account first.

Only computers you've paired can add, read or delete files, unless you make a link to one in mine. Anyone with that link can download that one file until the link ends (30 days at most) or you turn it off. Files aren't locked with `VAULT_KEY`: Cloudflare encrypts them where they're stored. To keep them somewhere else, like AWS S3, the vault can sign links to a bucket there instead.

## Running it locally

```
cd vault
pnpm install
cp .dev.vars.example .dev.vars
pnpm run dev
```

Then open http://localhost:8787. `pnpm test` runs the tests, and `pnpm run typecheck` checks the types.

## What's in here

| Path | What it is |
| --- | --- |
| `src/index.ts` | The routes |
| `src/owner.ts`, `src/pair.ts` | Passkey sign-in, and pairing computers |
| `src/connections.ts`, `src/call.ts`, `src/oauth.ts` | Connections, calls (and file uploads, streamed through `/call/upload`) and OAuth sign-ins |
| `src/files.ts`, `src/links.ts` | Files, in the vault's own R2 bucket, and links to share one |
| `src/sign.ts`, `src/s3.ts` | Links to files in S3 storage, signed here and good for a few minutes |
| `src/crypto.ts`, `src/db.ts` | Locking secrets with `VAULT_KEY`, and the D1 tables |
| `src/ui.ts`, `src/pages.ts` | The pages you see, in mine's own look |
| `public/fonts/` | mine's fonts, under the SIL Open Font License |
| `art/` | The artwork above. `sh art/render.sh` redraws it into `assets/` |
