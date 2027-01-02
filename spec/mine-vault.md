# mine vault

Version 1 · Draft

An agent on your computer runs as you. Whatever mine keeps on that computer, encrypted or not, an agent can reach: it can read the file, ask the operating system to decrypt it, or read mine's memory. So the only safe place for a secret is somewhere else.

A mine vault is that somewhere else. It's a small web service you run, or someone runs for you, that keeps the tokens and keys for your connections. mine never holds them. When mine calls one of your tools, it sends the request to the vault with placeholders where the secrets go; the vault fills them in, checks the request against rules only you can change, sends it on and hands back the answer. Neither mine, nor an agent, nor you on that computer ever sees a secret again after it goes in.

This document is the protocol, so you can run any vault you like. mine ships one ready to deploy (`vault/` in mine's repo) as a starting point, not a requirement.

## What a vault promises

1. **Secrets go in, never out.** No endpoint returns a secret, in whole or in part. Status says whether a value is set, never what it is.
2. **Each connection's hosts are pinned in the vault.** A secret is only ever sent to the hosts its connection named when the secret was stored, over https. The request can't widen them; only the owner can, in the vault's own pages.
3. **Only the definition is filled.** Placeholders are filled in the parts of a request that come from the connection's definition (its base address and auth headers, held by the vault). The path, query and body a caller sends are passed on exactly as given. Otherwise an agent could write `{{token}}` into a note through a connection and read the token back.
4. **The owner is a person.** Storing secrets, changing a connection's hosts or rules, and pairing a computer need the owner's passkey (or the vault's own sign-in), in a browser. A paired computer can only make calls.
5. **Every call is logged** with time, computer, connection, method, host and status, never bodies or secrets, and the owner can read the log.

## Pairing

1. The person enters the vault's address in mine (or follows a `mine://pair` link from the vault). mine reads `GET /.well-known/mine-vault`:

   ```json
   { "mineVault": 1, "name": "Tino's vault", "pair": "/pair", "features": ["oauth", "stream", "readOnly", "upload", "sign-s3", "files", "file-links"] }
   ```

2. mine makes a random one-time `code` (32 bytes, base64url) and opens `{pair}?code=<code>&name=<computer name>` in the browser. The vault shows the first 6 characters of the code, which mine shows too. The owner signs in, checks they match, and approves. A code is good for 10 minutes.
3. Meanwhile mine asks `POST /pair/claim` with `{ "code": "<code>" }` every couple of seconds. Until the owner approves, the answer is `202`. Once approved, it's `200 { "device": "<id>", "token": "<bearer>" }`, exactly once; after that the code is spent. Every later request carries `Authorization: Bearer <token>`. The owner can see and revoke paired computers in the vault; a revoked token gets `401` with a `vault-error` header.

Pointing mine at a vault is always the person's click in mine's window, never a command or an agent's tool: a vault mine was pointed at receives every secret entered afterwards.

## Connections

mine describes a connection to the vault with the same definition it uses itself (see [mine.json](mine-json.md)). `PUT /connections/{id}` registers it, or updates it. `id` is lowercase letters, digits and dashes.

```json
{
  "name": "GitHub",
  "base": "https://api.github.com",
  "hosts": ["api.github.com"],
  "auth": "fields",
  "fields": [{ "key": "token", "label": "Personal access token", "secret": true, "help": "…" }],
  "headers": { "Authorization": "Bearer {{token}}" }
}
```

- `base` and `hosts` may name fields (`https://{{host}}`): plain fields come with each call, secret ones from the vault.
- `auth` is `"fields"` (as above) or `"oauth"`. For OAuth, `headers` is left out (the vault sends `Authorization: Bearer <access token>`) and there's an `oauth` block: either `{ "authorize": "…", "token": "…", "scopes": ["…"], "extra": { … } }` for a web API, or `{ "mcp": true, "scopes": ["…"] }` for an MCP server, where the vault finds the sign-in itself (RFC 9728 and RFC 8414, then dynamic client registration). The OAuth client id and secret are the owner's, kept in the vault; the vault asks for them on the connect page when it has none for that sign-in.
- The first registration of an id takes effect straight away, since nothing is stored for it yet. A later change to `base`, `hosts`, `headers` or `oauth` waits for the owner to approve it in the vault, and until then calls keep using the old definition. The answer says which: `{ "status": "…", "pending": true }`.

To fill in the secrets, mine opens `GET /connections/{id}/connect` in the browser:

- **Fields:** the vault shows a form for each secret field and stores what's typed. Non-secret fields stay in mine and are sent with each call.
- **OAuth:** the vault runs the sign-in itself, with its own address as the redirect and its own client id and secret, and keeps the tokens. It refreshes them on its own.

`GET /connections/{id}` answers `{ "status": "connected" | "todo" | "broken", "set": ["token"], "account": "…" }`. `DELETE /connections/{id}` forgets it and its secrets.

## Calls

`POST /call`

```json
{
  "connection": "github",
  "method": "GET",
  "path": "/user/repos",
  "query": { "per_page": "50" },
  "headers": { "accept": "application/json" },
  "fields": { "org": "datanest" },
  "body": null,
  "redirect": "manual"
}
```

The vault:

1. Fills `base` and its pinned auth headers from the stored secrets, the `fields` mine sent, and `{{oauth}}` (the current access token). `{{base64:a:b}}` is `a:b` in base64, for Basic auth.
2. Builds the address: `path` on the end of `base`, or `path` alone if it's a full `https://` address. It refuses any host the connection doesn't pin.
3. Adds the caller's `headers`, then the auth headers over the top, and sends `body` untouched.
4. Answers with the service's status, headers (minus `set-cookie`) and body, streamed, plus a `vault-url` header with the address it sent to. With `"redirect": "manual"` a redirect comes back as is (the caller follows it with another call, checked again); with `"error"` a redirect is an error.

`body` is a string, sent as is; `method` is any HTTP method. A call times out after 60 seconds.

A service saying 401 to an OAuth connection makes the vault refresh and retry once. Errors from the vault itself are `{ "error": "…" }` with status 4xx, and a `vault-error: 1` header so they can't be mistaken for the service's.

### Uploads

A vault with the `upload` feature also takes files, for services that only take them as multipart/form-data (Jira attachments).

`POST /call/upload`, with:

- `vault-call`: the call as base64url JSON, everything `/call` takes except `body`. `method` is `POST`, `PUT` or `PATCH`.
- `content-type`: `multipart/form-data; boundary=…`, the body's own type, sent on to the service as it is. A `content-type` in the call's `headers` is ignored.
- `content-length`: required. A vault may set a limit (the reference vault's is 100 MB, Cloudflare's own) and answers 413 over it.
- The body: the multipart/form-data to send, built by mine from the files on disk.

The vault checks the call exactly as it checks `/call` (the connection, read only, the pinned hosts, its auth over the caller's headers) and streams the body through at its stated length, without holding it. The body is passed on untouched: nothing in it is filled. Since a stream can only be sent once, there's no retry after a 401; the vault refreshes a sign-in that's about to run out before it sends. An upload times out after 5 minutes. It's logged like any call, without the files.

### Signed links

S3 storage (AWS S3, Cloudflare R2, Backblaze B2, MinIO) doesn't take a token in a header: each request is signed with a secret key. A vault with the `sign-s3` feature signs links, and mine sends or fetches the file itself. The file never passes through the vault, so its size limits don't apply.

The connection's definition says how, with `auth: "fields"` and a `sign` block:

```json
{
  "name": "Files",
  "base": "https://<account>.r2.cloudflarestorage.com/my-files",
  "hosts": ["<account>.r2.cloudflarestorage.com"],
  "auth": "fields",
  "fields": [
    { "key": "access", "label": "Access key ID" },
    { "key": "secret", "label": "Secret access key", "secret": true }
  ],
  "headers": {},
  "sign": { "kind": "s3", "region": "auto", "access": "access", "secret": "secret" }
}
```

- `base` is the bucket's full address, with no placeholders, and its host must be in `hosts`.
- `access` and `secret` name the fields with the keys. The access key ID is a plain field, since every signed link shows it, but the vault keeps it and ignores a caller's value.
- A change to `sign` waits for the owner, like one to `base`.

`POST /sign`

```json
{ "connection": "files", "method": "PUT", "key": "2027/01/cat.png", "headers": { "content-type": "image/png", "content-length": "48213" }, "expires": 300 }
```

answers `{ "url": "…", "headers": { … }, "expires": 1798848000000 }`: a link (AWS Signature Version 4, in the query), the headers to send with it exactly, and when it stops working.

- `method` is `GET`, `HEAD`, `PUT` or `DELETE`. `key` is one object's key, not encoded, with no empty, `.` or `..` segments.
- With no `key`, a `GET` lists files, and `query` needs `list-type=2`.
- `query` and `headers` only take what reading, writing and listing files needs. S3 chooses what a request does from them (`?policy`, `x-amz-copy-source`), so a vault refuses the rest.
- `expires` is in seconds: 900 at most, 300 if it's left out. Anyone with a link can use it until then, and it can't be taken back.
- Read only covers it: `GET` and `HEAD` only. Each link is logged when it's signed, not when it's used.

### Files

A vault with the `files` feature keeps files itself, so storage needs no keys at all. Only a paired computer can reach them, with its token.

| Request | What it does |
| --- | --- |
| `GET /files?prefix=&cursor=` | `{ "files": [{ "key", "size", "type", "changed" }], "cursor"? }`. With a `cursor`, there's more |
| `GET /files/object?key=` | The file. `HEAD` and `Range` work too |
| `PUT /files/object?key=` | Adds one: the body is the file, with its `content-type` and `content-length` |
| `DELETE /files/object?key=` | Deletes it |
| `POST /files/upload?key=` | Starts a file in parts, with its `content-type`: `{ "upload": "…" }` |
| `PUT /files/upload?key=&upload=&part=1` | Adds a part: `{ "part": 1, "etag": "…" }`. Every part but the last is the same size, 5 MB at least |
| `POST /files/upload/finish?key=&upload=` | Puts them together: `{ "parts": [{ "part", "etag" }] }` |
| `DELETE /files/upload?key=&upload=` | Gives up on it |

- Keys follow the same rules as signed links.
- A file is never replaced: adding one with a key that's taken is a 409.
- A vault may limit the size of a request (the reference vault's is 100 MB) and answers 413 over it. Bigger files go in parts.
- Files are served as downloads, sandboxed, since they share an address with the owner's sign-in.
- Adding, reading, deleting and listing are logged, without the file's key.

#### Links to share

A vault with the `file-links` feature can give one file a link that anyone can open, without an account. Only mine's person makes one, by clicking: mine never makes a link for an agent.

| Request | What it does |
| --- | --- |
| `GET /files/links` | `{ "links": [{ "key", "name", "url", "expires" }] }`, the ones that still work. `expires` is in milliseconds |
| `POST /files/links` | Makes one: `{ "key", "name", "days" }`, answering `{ "key", "name", "url", "expires" }`. `name` is what it downloads as; `days` is 1 to 30, 7 if it's left out |
| `DELETE /files/links?key=` | Turns it off, straight away |

- A file has one link at most. Making another turns the last one off.
- Deleting the file turns its link off for good, even if the same file is added again.
- The link's token is 32 random bytes. The vault looks it up by its hash, and keeps it only sealed, to show the person again.
- The link only ever downloads that file, sandboxed, and names no other. A link that has ended and one that never was look the same.
- Each time a link is opened, it's logged, without its key or token.

## Rules a vault may add

A vault may hold rules per connection and enforce them on every call: read only (GET and HEAD, plus MCP calls to tools that say they're read only), allowed paths, a rate limit, or asking the owner (on their phone, say) before a call that could change something. A call a rule refuses gets 403 with a `vault-error` header.

## mine's own keys

mine keeps the key for its decisions model (the small model that turns speech into commands) in the vault too, as a connection for each provider, called `mine-decisions-<provider>` (`mine-decisions-openai`), with `auth: "fields"` and one secret field, `key`. Nothing about it is special to the vault.

## Not covered

- Programs mine runs on the person's computer (local sources) keep their own sign-in.
- An agent on the paired computer can still make calls through mine: that's the point. It can't take the secrets away or use them once the computer is revoked.
