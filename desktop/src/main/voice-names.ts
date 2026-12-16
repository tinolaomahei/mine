import { readdirSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { isRemote } from '@shared/computers'
import { connectionsState } from './connections'
import { computersState } from './remote/computers'
import { loadScreens } from './screens'
import { getSettings } from './settings'
import { widgets } from './widgets'

// The names in the person's world, for every run. They talk by voice and the speech
// model mishears names ("mind" for mine, a project's name as two other words), so
// the agent gets them to read a sentence that makes no sense against.

const MAX = 40

/** The last part of a folder, on this computer or another (ssh://box/home/me/code → code). */
const lastPart = (loc: string) => (isRemote(loc) ? loc.replace(/\/+$/, '').split('/').pop() ?? '' : basename(loc))

const list = (xs: Iterable<string>) => [...new Set([...xs].map((x) => x.trim()).filter(Boolean))].slice(0, MAX)

/** Folders beside the one the agent works in: likely the person's other projects. */
function beside(workdir: string): string[] {
  if (!workdir || isRemote(workdir)) return []
  try {
    return readdirSync(dirname(workdir), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
      .map((e) => e.name)
  } catch {
    return []
  }
}

export function namesBrief(workdir: string): string {
  const parts: string[] = []
  const add = (label: string, names: string[]) => names.length && parts.push(`- ${label}: ${names.join(', ')}`)
  const s = getSettings()
  add('This app', ['mine'])
  add('Words they taught mine in their own voice', list((s.speechWords ?? []).map((w) => w.meant)))
  add('The folder you work in', list([lastPart(workdir)]))
  add('Folders beside it (their other projects)', list(beside(workdir).filter((n) => n !== lastPart(workdir))))
  add('Folders they’ve worked in', list(Object.values(s.folders ?? {}).map(lastPart).filter((n) => n !== lastPart(workdir))))
  const screens = loadScreens()
  add('Screens', list(screens.map((x) => x.name)))
  add('Screens’ folders', list(screens.flatMap((x) => (x.folder ? [lastPart(x.folder)] : []))))
  try {
    add('Connections', list(connectionsState().connections.map((c) => c.name)))
  } catch {
    /* none yet */
  }
  try {
    add('Other computers', list(computersState().computers.map((c) => c.name)))
  } catch {
    /* none yet */
  }
  add('Their widgets', list(widgets().filter((w) => w.source !== 'native').map((w) => w.title)))
  if (parts.length <= 1) return ''
  return [
    'Names the person may say. They often talk by voice and the speech model mishears names, splitting one into ordinary words or swapping in a word that sounds alike ("mind" for mine). When something they say doesn’t quite make sense, check whether it sounds like one of these and read it that way. If it changes what you do and you aren’t sure, say which you took it to be. When one of their names keeps coming through wrong, offer to teach mine that way of writing it with add_voice_words.',
    ...parts,
  ].join('\n')
}
