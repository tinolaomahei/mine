import { isMenuIcon, MENU_DEPTH, type MenuGroup, type MenuNode, type Screen } from './widgets'

// The screens menu: the person's screens in their own order, some in named
// groups, groups inside groups. Kept beside the screens (screens.json) as a
// tree of ids, so a screen's own record never changes when it moves.

const ID = /^[A-Za-z0-9_-]{1,64}$/
const MAX_GROUPS = 60

/** A tree from anywhere, made safe: known shapes only, each screen once, groups no deeper than MENU_DEPTH. */
export function cleanMenu(raw: unknown): MenuNode[] {
  const seen = new Set<string>()
  let groups = 0
  const walk = (list: unknown, depth: number): MenuNode[] => {
    if (!Array.isArray(list)) return []
    const out: MenuNode[] = []
    for (const r of list.slice(0, 500)) {
      const n = (r ?? {}) as Record<string, unknown>
      if (typeof n.id !== 'string' || !ID.test(n.id) || seen.has(n.id)) continue
      if (n.kind === 'screen') {
        seen.add(n.id)
        out.push({ kind: 'screen', id: n.id })
      } else if (n.kind === 'group' && groups < MAX_GROUPS) {
        seen.add(n.id)
        groups++
        // too deep: what's inside comes up a level rather than being lost
        const items = walk(n.items, depth + 1)
        if (depth > MENU_DEPTH) {
          out.push(...items)
          continue
        }
        out.push({
          kind: 'group',
          id: n.id,
          name:
            String(n.name ?? 'Group')
              .trim()
              .slice(0, 60) || 'Group',
          ...(isMenuIcon(n.icon) ? { icon: n.icon } : {}),
          ...(n.open === false ? { open: false } : {}),
          items,
        })
      }
    }
    return out
  }
  return walk(raw, 1)
}

/** The tree with every screen in it exactly once: gone ones drop out, new ones go at the end. */
export function arrangeMenu(screens: Screen[], menu: MenuNode[]): MenuNode[] {
  const there = new Set(screens.map((s) => s.id))
  const placed = new Set<string>()
  const keep = (list: MenuNode[]): MenuNode[] =>
    list.flatMap((n): MenuNode[] => {
      if (n.kind === 'group') return [{ ...n, items: keep(n.items) }]
      if (!there.has(n.id) || placed.has(n.id)) return []
      placed.add(n.id)
      return [n]
    })
  const tree = keep(menu)
  for (const s of screens) if (!placed.has(s.id)) tree.push({ kind: 'screen', id: s.id })
  return tree
}

/** Every group in the tree, with how deep it sits (1 is the top) and the group it's in. */
export function groupsOf(menu: MenuNode[]): { group: MenuGroup; depth: number; parent: string | null }[] {
  const out: { group: MenuGroup; depth: number; parent: string | null }[] = []
  const walk = (list: MenuNode[], depth: number, parent: string | null) => {
    for (const n of list)
      if (n.kind === 'group') {
        out.push({ group: n, depth, parent })
        walk(n.items, depth + 1, n.id)
      }
  }
  walk(menu, 1, null)
  return out
}

export function findNode(menu: MenuNode[], id: string): MenuNode | undefined {
  for (const n of menu) {
    if (n.id === id) return n
    if (n.kind === 'group') {
      const f = findNode(n.items, id)
      if (f) return f
    }
  }
}

/** The group a row sits in, or null at the top. undefined if it isn't there. */
export function parentOf(menu: MenuNode[], id: string): string | null | undefined {
  for (const n of menu) {
    if (n.id === id) return null
    if (n.kind === 'group') {
      const p = parentOf(n.items, id)
      if (p !== undefined) return p ?? n.id
    }
  }
}

/** How many levels of groups a node holds (0 for a screen or an empty group's contents). */
const height = (n: MenuNode): number => (n.kind === 'group' ? 1 + Math.max(0, ...n.items.map(height)) : 0)
/** How deep a node sits: 0 at the top. */
function depthOf(menu: MenuNode[], id: string, d = 0): number {
  for (const n of menu) {
    if (n.id === id) return d
    if (n.kind === 'group') {
      const r = depthOf(n.items, id, d + 1)
      if (r >= 0) return r
    }
  }
  return -1
}

/** Take a node out of the tree. */
export function without(menu: MenuNode[], id: string): MenuNode[] {
  return menu.filter((n) => n.id !== id).map((n) => (n.kind === 'group' ? { ...n, items: without(n.items, id) } : n))
}

/** Change one group. */
export function editGroup(menu: MenuNode[], id: string, fn: (g: MenuGroup) => MenuGroup): MenuNode[] {
  return menu.map((n) => (n.kind !== 'group' ? n : n.id === id ? fn(n) : { ...n, items: editGroup(n.items, id, fn) }))
}

/** Put a node into the list a group holds (or the top, for null) at an index. */
function insertInto(menu: MenuNode[], parent: string | null, at: number, node: MenuNode): MenuNode[] {
  if (parent === null) return [...menu.slice(0, at), node, ...menu.slice(at)]
  return editGroup(menu, parent, (g) => ({ ...g, open: true, items: [...g.items.slice(0, at), node, ...g.items.slice(at)] }))
}

export type Drop = { target: string; where: 'before' | 'after' | 'into' } | { target: null; where: 'end' }

/** Whether a node can land there: a group never goes into itself, and nothing goes deeper than MENU_DEPTH. */
export function canDrop(menu: MenuNode[], id: string, drop: Drop): boolean {
  if (drop.target === id) return false
  const node = findNode(menu, id)
  if (!node) return false
  if (drop.target === null) return true
  // a group can't land anywhere inside itself
  if (node.kind === 'group' && findNode(node.items, drop.target)) return false
  const target = findNode(menu, drop.target)
  if (!target) return false
  // dropping onto a screen makes a new group of the two: one level more than where it sits
  const levelAt = drop.where === 'into' ? depthOf(menu, drop.target) + 1 : depthOf(menu, drop.target)
  if (drop.where === 'into' && target.kind === 'screen' && node.kind === 'group') return false
  return levelAt + height(node) <= MENU_DEPTH
}

/**
 * Move a node. Onto a group it goes in, at the end. Onto a screen the two
 * become a new group, made with newGroup's id and name, in the target's place.
 */
export function moveNode(menu: MenuNode[], id: string, drop: Drop, newGroup?: { id: string; name: string }): MenuNode[] {
  if (!canDrop(menu, id, drop)) return menu
  const node = findNode(menu, id)!
  const rest = without(menu, id)
  if (drop.target === null) return [...rest, node]
  const parent = parentOf(rest, drop.target)
  if (parent === undefined) return menu
  const siblings = parent === null ? rest : (findNode(rest, parent) as MenuGroup).items
  const at = siblings.findIndex((n) => n.id === drop.target)
  if (drop.where === 'before') return insertInto(rest, parent, at, node)
  if (drop.where === 'after') return insertInto(rest, parent, at + 1, node)
  const target = siblings[at]
  if (target.kind === 'group') return editGroup(rest, target.id, (g) => ({ ...g, open: true, items: [...g.items, node] }))
  if (!newGroup) return menu
  const group: MenuGroup = { kind: 'group', id: newGroup.id, name: newGroup.name, open: true, items: [target, node] }
  return insertInto(without(rest, target.id), parent, at, group)
}

/** Move a node one place up or down among its neighbours, or to the top or bottom of them. */
export function shiftNode(menu: MenuNode[], id: string, way: 'up' | 'down' | 'top' | 'bottom'): MenuNode[] {
  const parent = parentOf(menu, id)
  if (parent === undefined) return menu
  const siblings = parent === null ? menu : (findNode(menu, parent) as MenuGroup).items
  const at = siblings.findIndex((n) => n.id === id)
  const to = way === 'up' ? at - 1 : way === 'down' ? at + 1 : way === 'top' ? 0 : siblings.length - 1
  if (to < 0 || to >= siblings.length || to === at) return menu
  const list = siblings.filter((n) => n.id !== id)
  list.splice(to, 0, siblings[at])
  return parent === null ? list : editGroup(menu, parent, (g) => ({ ...g, items: list }))
}

/** Take a group away, leaving what was in it where the group was. */
export function ungroup(menu: MenuNode[], id: string): MenuNode[] {
  return menu.flatMap((n): MenuNode[] => (n.kind !== 'group' ? [n] : n.id === id ? ungroup(n.items, id) : [{ ...n, items: ungroup(n.items, id) }]))
}

/** The names of the groups a row sits in, outermost first. Empty at the top, or if it isn't there. */
export function pathTo(menu: MenuNode[], id: string): string[] {
  for (const n of menu) {
    if (n.id === id) return []
    if (n.kind === 'group') {
      const inner = pathTo(n.items, id)
      if (inner.length || findNode(n.items, id)) return [n.name, ...inner]
    }
  }
  return []
}

/**
 * A workspace, as the person sees it: a group at the top of the menu, whose
 * screens (and the groups inside it) are its channels. A screen in no group is
 * a workspace with just itself in it. Its id is the group's, or the screen's.
 */
export type Space = { id: string; name: string; icon?: string; group: boolean; nodes: MenuNode[]; screens: string[] }

/** Every workspace, in the menu's order. A group with no screens in it has nowhere to go, so it isn't one yet. */
export function spacesOf(screens: Screen[], menu: MenuNode[]): Space[] {
  return arrangeMenu(screens, menu).flatMap((n): Space[] => {
    if (n.kind === 'group') {
      const inside = screenOrder(n.items)
      return inside.length ? [{ id: n.id, name: n.name, icon: n.icon, group: true, nodes: n.items, screens: inside }] : []
    }
    const s = screens.find((x) => x.id === n.id)
    return s ? [{ id: s.id, name: s.name, icon: s.icon, group: false, nodes: [n], screens: [s.id] }] : []
  })
}

/** Screens in the order the menu shows them, top to bottom. */
export function screenOrder(menu: MenuNode[]): string[] {
  return menu.flatMap((n) => (n.kind === 'screen' ? [n.id] : screenOrder(n.items)))
}
