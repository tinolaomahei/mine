import { type Def, getRow, held, heldKeys, hostsOf } from './connections'
import { vaultKey } from './crypto'
import { allowedHost } from './fill'
import { parseSign, signLink, type SignRequest } from './s3'
import { type Env, json, now, Refused, vaultError } from './util'

// POST /sign: a link to one file in S3 storage, good for a few minutes. mine
// then sends or fetches the file itself, so files never pass through the vault
// and the secret key never leaves it. The bucket comes from the stored
// definition and a caller only names a key inside it. What can be signed is
// kept to reading, writing, deleting and listing files (s3.ts).

export async function sign(env: Env, ctx: ExecutionContext, deviceId: string, input: unknown): Promise<Response> {
  const connection = (input as { connection?: unknown } | null)?.connection
  if (typeof connection !== 'string' || !connection) throw new Refused(400, 'Say which connection.')
  let r: Required<SignRequest>
  try {
    r = parseSign(input)
  } catch (e) {
    throw new Refused(400, (e as Error).message)
  }

  const answer = (status: number, host: string, res: Response) => {
    ctx.waitUntil(env.DB.prepare('INSERT INTO log (at, device, connection, method, host, status) VALUES (?, ?, ?, ?, ?, ?)').bind(now(), deviceId, connection.slice(0, 64), r.method, host.slice(0, 255), status).run())
    return res
  }
  const refuse = (status: number, error: string, host = '') => answer(status, host, vaultError(status, error))

  const row = await getRow(env, connection)
  if (!row) return refuse(404, `The vault doesn’t know the connection “${connection}”.`)
  const d = JSON.parse(row.def) as Def
  if (!d.sign) return refuse(400, `${d.name} isn’t S3 storage, so the vault can’t sign links for it.`)
  const key = await vaultKey(env)
  if (!key) return refuse(503, 'The vault isn’t set up yet: it needs its key.')
  if (row.read_only && r.method !== 'GET' && r.method !== 'HEAD') return refuse(403, `${d.name} is read only in the vault, so it can’t ${r.method}.`)
  const values = await held(env, key, row.id)
  if (!heldKeys(d).every((k) => values[k])) return refuse(409, `${d.name} isn’t set up in the vault yet.`)
  const base = new URL(d.base)
  if (!allowedHost(base, hostsOf(d, {}))) return refuse(403, `${base.host} isn’t one of ${d.name}’s hosts.`, base.host)

  const link = await signLink(d.base, { access: values[d.sign.access], secret: values[d.sign.secret], region: d.sign.region }, r)
  return answer(200, base.host, json(link))
}
