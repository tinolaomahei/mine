// Which part of mine a command belongs to, for the grouped commands view.
// Worked out from its name (then title), so new commands land somewhere
// sensible without being tagged. First match wins, so order matters:
// "set-screen-theme" is about a screen, "screen-settings" too.

const AREAS: [string, RegExp][] = [
  ['Channels and agents', /\b(channels?|(create|edit|delete|message)-agent)\b/],
  ['Workspaces', /\b(screens?|workspaces?|board|dock|menu-icon|group)\b/],
  ['Widgets', /\b(widgets?|marketplace|arrange)\b/],
  ['Conversations', /\b(conversations?|agents?|history|compact|message|queue|queued|quote|reply|replies|code|latest|reading)\b/],
  ['Look', /\b(themes?|appearance|dark|light)\b/],
  ['Files and folders', /\b(folders?|files?|explorer|markdown)\b/],
  ['Phone', /\b(phones?)\b/],
  ['Other computers', /\b(computers?|kit|alone)\b/],
  ['Connections', /\b(connections?|connect|tools?|sync|syncing)\b/],
  ['Data', /\b(collections?|data)\b/],
  ['Voice and camera', /\b(input|hands-free|camera|microphone|screenshot|voice)\b/],
  ['Settings and privacy', /\b(settings|usage|anonymous|updates?|allowed|allowing|decisions)\b/],
  ['Getting around', /\b(back|forward|commands)\b/],
]

export const OTHER_AREA = 'Everything else'

/** Where widgets go: saying a widget's phrase shows it. */
export const WIDGET_AREA = 'Show a widget'

export function areaOf(name: string, title = ''): string {
  for (const text of [name, title.toLowerCase()]) for (const [area, re] of AREAS) if (re.test(text)) return area
  return OTHER_AREA
}

/** The order groups show in. */
export const AREA_ORDER = [...AREAS.map(([a]) => a), WIDGET_AREA, OTHER_AREA]
