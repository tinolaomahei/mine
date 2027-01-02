import { createSocket, type Socket as Udp } from 'node:dgram'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { answer, Frames, type KeyPair, type Sealed } from './secure'

// Where phones reach mine: one TCP port on the local network, and a UDP port
// that answers "is there a mine here?". It's only open while the person has
// phones turned on. Everything after the handshake is sealed (secure.ts), and a
// phone nobody let in gets nothing but its name on a card (index.ts).

const HANDSHAKE_MS = 10_000
const QUIET_MS = 35_000
const STRANGERS = 8

export type Message = { t: string; [field: string]: unknown }
export type Line = {
  /** The phone's lasting public key: who it is. */
  key: string
  code: string
  address: string
  send: (m: Message) => void
  close: (last?: Message) => void
}
export type LinkDeps = {
  me: () => { key: KeyPair; id: string; name: string; version: number }
  port: number
  /** A phone finished its handshake and said its name. It may not be one that's been let in. */
  onHello: (line: Line, hello: Message) => void
  onMessage: (line: Line, m: Message) => void
  onClose: (line: Line) => void
  /** Whether it's been let in: until then it may only wait. */
  allowed: (line: Line) => boolean
}

let server: Server | undefined
let udp: Udp | undefined
const sockets = new Set<Socket>()
/** The ones that have been let in. */
const known = new Set<Socket>()

export const linkPort = () => (server?.listening ? (server.address() as AddressInfo).port : 0)

/** This computer's addresses on its networks, likeliest first. */
export function addresses(): string[] {
  const out: { ip: string; rank: number }[] = []
  for (const [name, list] of Object.entries(networkInterfaces()))
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue
      // virtual adapters (Docker, WSL, Hyper-V, VPNs) are real addresses no phone can reach
      out.push({ ip: a.address, rank: /vethernet|docker|wsl|virtualbox|vmware|hyper-v|tailscale|zerotier|tap|tun/i.test(name) ? 2 : a.address.startsWith('192.168.') ? 0 : 1 })
    }
  return out.sort((a, b) => a.rank - b.rank).map((a) => a.ip)
}

function accept(sock: Socket, d: LinkDeps) {
  if ([...sockets].filter((s) => !known.has(s)).length >= STRANGERS) return void sock.destroy()
  sockets.add(sock)
  sock.setNoDelay(true)
  const frames = new Frames(4096)
  let shake: ReturnType<typeof answer> | undefined
  let link: Sealed | undefined
  let line: Line | undefined
  let hello = false
  const timer = setTimeout(() => sock.destroy(), HANDSHAKE_MS)
  const write = (b: Buffer) => void (sock.writable && sock.write(Frames.wrap(b)))

  const take = (f: Buffer) => {
    if (!shake) {
      shake = answer(f, d.me())
      write(shake.reply)
    } else if (!link) {
      const r = shake.finish(f)
      link = r.link
      const sealed = r.link
      line = {
        key: r.theirs,
        code: r.code,
        address: sock.remoteAddress ?? '',
        send: (m) => void (sock.writable && write(sealed.seal(JSON.stringify(m)))),
        close: (last) => {
          if (last && sock.writable) write(sealed.seal(JSON.stringify(last)))
          sock.end()
          setTimeout(() => sock.destroy(), 500).unref()
        },
      }
    } else {
      const m = JSON.parse(link.open(f).toString('utf8')) as Message
      if (!m || typeof m.t !== 'string') throw new Error('Not a message.')
      if (!hello) {
        if (m.t !== 'hello') throw new Error('It should say hello first.')
        hello = true
        clearTimeout(timer)
        sock.setTimeout(QUIET_MS, () => sock.destroy())
        d.onHello(line!, m)
      } else if (m.t === 'ping') line!.send({ t: 'pong' })
      else if (d.allowed(line!)) d.onMessage(line!, m)
    }
  }
  sock.on('data', (chunk) => {
    try {
      // a stranger gets to say very little
      if (line && !known.has(sock) && d.allowed(line)) {
        known.add(sock)
        frames.max = 2 * 1024 * 1024
      }
      for (const f of frames.push(chunk)) take(f)
    } catch {
      // wrong key, wrong shape, or not a phone at all
      sock.destroy()
    }
  })
  sock.on('error', () => {})
  sock.on('close', () => {
    clearTimeout(timer)
    sockets.delete(sock)
    known.delete(sock)
    if (line && hello) d.onClose(line)
  })
}

export async function openLink(d: LinkDeps): Promise<void> {
  closeLink()
  const listen = (port: number) =>
    new Promise<Server>((ok, fail) => {
      const s = createServer((sock) => accept(sock, d))
      s.once('error', fail)
      s.listen(port, '0.0.0.0', () => {
        s.off('error', fail)
        s.on('error', () => {})
        ok(s)
      })
    })
  // another mine on this computer (a dev copy) may have the usual port; phones learn the real one from the answer below
  server = await listen(d.port).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' || err.code === 'EACCES') return listen(0)
    throw err
  })
  const u = createSocket({ type: 'udp4', reuseAddr: true })
  udp = u
  u.on('error', () => u.close())
  u.on('message', (msg, from) => {
    try {
      const q = JSON.parse(msg.toString('utf8'))
      if (q.mine !== 'find') return
      const me = d.me()
      u.send(JSON.stringify({ mine: 'here', v: 1, id: me.id, name: me.name, port: linkPort(), os: process.platform }), from.port, from.address)
    } catch {
      /* not for mine */
    }
  })
  u.bind(d.port, '0.0.0.0')
}

export function closeLink() {
  for (const s of sockets) s.destroy()
  sockets.clear()
  known.clear()
  server?.close()
  server = undefined
  try {
    udp?.close()
  } catch {
    /* closed already */
  }
  udp = undefined
}
