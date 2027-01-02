import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { cleanTeam, type Team } from '@shared/team'

// The person's agents, and the channels and direct messages of each workspace
// (shared/team.ts), in one small file: userData/team.json. What's said in them
// is kept with every other conversation (conversations.ts).

const file = () => join(app.getPath('userData'), 'team.json')

export function loadTeam(): Team {
  try {
    return cleanTeam(JSON.parse(readFileSync(file(), 'utf8')))
  } catch {
    return cleanTeam(null)
  }
}

function saveTeam(raw: unknown): Team {
  const team = cleanTeam(raw)
  const f = file()
  mkdirSync(dirname(f), { recursive: true })
  const tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(team, null, 1))
  renameSync(tmp, f)
  return team
}

/** From a backup: what isn't here already, for the workspaces that are. */
export function restoreTeam(raw: unknown, workspaces: Set<string>) {
  const got = cleanTeam(raw)
  const here = loadTeam()
  const team = saveTeam({
    agents: [...here.agents, ...got.agents.filter((a) => !here.agents.some((x) => x.id === a.id) && (!a.workspace || workspaces.has(a.workspace)))],
    channels: [...here.channels, ...got.channels.filter((c) => !here.channels.some((x) => x.id === c.id) && workspaces.has(c.workspace))],
    dms: [...here.dms, ...got.dms.filter((d) => workspaces.has(d.workspace))],
  })
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('team:changed', team)
}

export function wireTeam() {
  ipcMain.handle('team:get', () => loadTeam())
  ipcMain.handle('team:save', (_e, team: unknown) => saveTeam(team))
}
