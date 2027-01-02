import { getSecret } from '../secrets'
import { vaultOn, vaultRequest, vaultSign } from '../vault'
import * as bucket from './objects'
import type { Signer, StoredObject } from './objects'
import { parseSign, signLink } from './s3'
import * as inVault from './vault-files'

// Where the person's files go: the vault's own bucket, which needs no keys, or
// any S3 storage. For S3, their vault signs the links when there is one,
// otherwise this computer does, with keys kept like every other secret.
// Nothing else in mine sees the keys.

export type S3Store = {
  kind: 's3'
  /** Its connection id in the vault, and the name its keys are kept under here. */
  id: string
  name: string
  /** The bucket's address: https://bucket.s3.eu-west-1.amazonaws.com, or https://host/bucket. */
  base: string
  /** "auto" on R2. */
  region: string
}

export type Store = { kind: 'vault' } | S3Store

/** What mine can do with files, wherever they are. */
export type Files = {
  put: (key: string, path: string, type: string) => Promise<{ size: number }>
  get: (key: string) => Promise<Response>
  remove: (key: string) => Promise<void>
  list: (prefix: string, next?: string) => Promise<{ objects: StoredObject[]; next?: string }>
}

export function filesIn(s: Store): Files {
  if (s.kind === 'vault')
    return {
      put: (key, path, type) => inVault.putFile(vaultRequest, key, path, type),
      get: (key) => inVault.getObject(vaultRequest, key),
      remove: (key) => inVault.removeObject(vaultRequest, key),
      list: (prefix, next) => inVault.listObjects(vaultRequest, prefix, next),
    }
  const signer = signerFor(s)
  return {
    put: (key, path, type) => bucket.putFile(signer, key, path, type),
    get: (key) => bucket.getObject(signer, key),
    remove: (key) => bucket.removeObject(signer, key),
    list: (prefix, next) => bucket.listObjects(signer, prefix, next),
  }
}

/** Where a store's keys are kept on this computer, as { access, secret }, when there's no vault. */
export const keysAt = (id: string) => `storage:${id}`

/** The store as a connection, for the vault (spec/mine-vault.md, Signed links). */
export const definitionOf = (s: S3Store) => ({
  name: s.name,
  base: s.base,
  hosts: [new URL(s.base).host],
  auth: 'fields',
  fields: [
    { key: 'access', label: 'Access key ID' },
    { key: 'secret', label: 'Secret access key', secret: true },
  ],
  headers: {},
  sign: { kind: 's3', region: s.region, access: 'access', secret: 'secret' },
})

export const signerFor =
  (s: S3Store): Signer =>
  async (request) => {
    const r = parseSign(request)
    if (vaultOn()) {
      const link = await vaultSign(s.id, () => definitionOf(s), r)
      // a file only ever goes to the bucket the person chose, whatever the vault has on record
      if (new URL(link.url).origin !== new URL(s.base).origin) throw new Error(`Your vault has a different address for ${s.name}. Approve the change there, then try again.`)
      return link
    }
    const kept = getSecret(keysAt(s.id))
    if (!kept) throw new Error(`${s.name} needs its keys.`)
    const { access, secret } = JSON.parse(kept) as { access: string; secret: string }
    return signLink(s.base, { access, secret, region: s.region }, r)
  }
