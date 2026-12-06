import type { MenuNode, Screen } from './widgets'

// Export all: everything the person has made in mine, as one zip they keep
// (a backup, or a move to another computer), and bringing one back in.
// Nothing secret goes in it: no tokens, typed-in values, approvals or keys.

export type BackupCounts = {
  screens: number
  groups: number
  widgets: number
  commands: number
  themes: number
  connections: number
  syncs: number
  collections: number
  data: number
  files: number
  conversations: number
}

export type BackupExport = { path: string; counts: BackupCounts; notes: string[] }

export type BackupImport = {
  counts: BackupCounts
  /** New screens for the window to add, with their ids as they were. */
  screens: Screen[]
  /** Where they go in the screens menu, groups and all. */
  menu: MenuNode[]
  /** What needs the person: commands, widgets and syncs to approve, connections to sign in to again. */
  waiting: { commands: number; widgets: number; sources: number; connections: number }
  notes: string[]
}

export const BACKUP_MANIFEST = 'mine-backup.json'
