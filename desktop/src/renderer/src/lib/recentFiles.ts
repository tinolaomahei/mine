// The files last opened or saved, newest first, for "Go to a file" before anything's typed.

const KEY = 'mine.recentFiles'
const MAX = 40

export function recentFiles(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function noteRecent(path: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify([path, ...recentFiles().filter((p) => p !== path)].slice(0, MAX)))
  } catch {
    /* storage unavailable: nothing to keep */
  }
}

/** A path as it reads from a folder, or null if it isn't inside it. */
export function within(root: string, path: string): string | null {
  const at = root.replace(/[\\/]+$/, '')
  const next = path[at.length]
  return path.toLowerCase().startsWith(at.toLowerCase()) && (next === '/' || next === '\\') ? path.slice(at.length + 1) : null
}
