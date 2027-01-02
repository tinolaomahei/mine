// Files a phone sends, put back together from the pieces they come in. Each
// piece says where it starts, and the answer says how much is here, which is
// where the next one starts. It imports nothing, so a plain Node test can run it.

export const PARCEL_MAX = 50 * 1024 * 1024
const NAME_MAX = 200

type Parcel = { id: string; name: string; size: number; have: number; parts: Buffer[] }
export type Took = { id: string; have: number; done?: true; error?: string; file?: { name: string; bytes: Buffer } }

export class Parcels {
  /** One at a time from each phone. */
  private open = new Map<string, Parcel>()
  /** Ones that arrived, so a phone that missed the answer doesn't send it twice. */
  private done = new Set<string>()

  take(from: string, m: Record<string, unknown>): Took {
    const id = String(m.id ?? '').slice(0, 60)
    const key = `${from}:${id}`
    const size = Number(m.size)
    const no = (error: string): Took => {
      this.open.delete(from)
      return { id, have: 0, error }
    }
    if (!id || !Number.isInteger(size) || size < 0) return no('That didn’t come through right.')
    if (this.done.has(key)) return { id, have: size, done: true }
    if (size > PARCEL_MAX) return no(`That’s more than ${PARCEL_MAX / 1024 / 1024} MB, too big to send.`)
    // the start of one always begins it again: the line may have dropped halfway
    if (m.at === 0) this.open.set(from, { id, name: String(m.name ?? '').slice(-NAME_MAX), size, have: 0, parts: [] })
    const p = this.open.get(from)
    if (!p || p.id !== id || p.size !== size || m.at !== p.have) return no('Part of it went missing. Send it again.')
    const bytes = Buffer.from(String(m.bytes ?? ''), 'base64')
    if (p.have + bytes.length > size || (!bytes.length && size)) return no('That didn’t come through right.')
    p.parts.push(bytes)
    p.have += bytes.length
    if (p.have < size) return { id, have: p.have }
    this.open.delete(from)
    this.done.add(key)
    if (this.done.size > 500) this.done.delete(this.done.values().next().value!)
    return { id, have: size, done: true, file: { name: p.name, bytes: Buffer.concat(p.parts) } }
  }

  /** The phone went away: what was halfway starts again when it's back. */
  drop(from: string) {
    this.open.delete(from)
  }
}
