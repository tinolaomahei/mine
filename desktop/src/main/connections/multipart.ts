import { randomBytes } from 'node:crypto'
import { openAsBlob, statSync } from 'node:fs'

// A multipart/form-data body for uploading files through a connection (Jira
// attachments), as one Blob: text parts, then each file as a Blob backed by
// the file on disk. Nothing is read until it's sent, its size is exact (so it
// goes with a Content-Length, not chunked), and it's the same body whether it
// goes straight to the service or through a vault's /call/upload.

export type FileOut = { field: string; path: string; name: string; size: number; type: string }

/** A part's name or file name in its header: quotes and line breaks can't break out of it. */
const quoted = (s: string) => s.replace(/"/g, '%22').replace(/\r/g, '%0D').replace(/\n/g, '%0A')

export async function multipart(fields: Record<string, string>, files: FileOut[]): Promise<{ blob: Blob; type: string }> {
  const boundary = `----mine${randomBytes(16).toString('hex')}`
  const parts: (string | Blob)[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${quoted(k)}"\r\n\r\n${v}\r\n`)
  for (const f of files) {
    // checked before the person was asked; it mustn't have changed since
    const st = statSync(f.path)
    if (!st.isFile() || st.size !== f.size) throw new Error(`${f.name} changed after it was checked. Try again.`)
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(f.field)}"; filename="${quoted(f.name)}"\r\nContent-Type: ${f.type}\r\n\r\n`,
      await openAsBlob(f.path),
      '\r\n',
    )
  }
  parts.push(`--${boundary}--\r\n`)
  return { blob: new Blob(parts), type: `multipart/form-data; boundary=${boundary}` }
}
