import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { arrangeMenu, canDrop, editGroup, findNode, moveNode, shiftNode, ungroup, type Drop } from '@shared/menu'
import type { MenuGroup, MenuNode, Screen, ScreenKind, ScreenItem, WidgetInfo } from '@shared/widgets'
import { firstFree } from './grid'

// The person's screens, kept in main (screens.json) and edited here, with the
// menu that orders and groups them. Changes apply at once and save a moment
// later.

const uid = (): string => crypto.randomUUID().replace(/-/g, '').slice(0, 12)

export function useScreens() {
  const [screens, setScreens] = useState<Screen[] | null>(null)
  const latest = useRef<Screen[]>([])
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const [menuRaw, setMenuRaw] = useState<MenuNode[]>([])
  const latestMenu = useRef<MenuNode[]>([])
  const menuTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    void Promise.all([window.mine.screens.list(), window.mine.screens.menu()]).then(([s, m]) => {
      latest.current = s
      latestMenu.current = m
      setMenuRaw(m)
      setScreens(s)
    })
  }, [])

  const save = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void window.mine.screens.save(latest.current), 250)
  }
  // anything pending goes before the window does
  useEffect(() => {
    const flush = () => {
      clearTimeout(timer.current)
      clearTimeout(menuTimer.current)
      void window.mine.screens.save(latest.current)
      void window.mine.screens.saveMenu(latestMenu.current)
    }
    window.addEventListener('beforeunload', flush)
    return () => window.removeEventListener('beforeunload', flush)
  }, [])

  const change = useCallback((fn: (all: Screen[]) => Screen[]) => {
    const next = fn(latest.current)
    latest.current = next
    setScreens(next)
    save()
  }, [])

  /** Change the menu. It always starts from every screen being in it once. */
  const changeMenu = useCallback((fn: (menu: MenuNode[]) => MenuNode[]) => {
    const next = fn(arrangeMenu(latest.current, latestMenu.current))
    latestMenu.current = next
    setMenuRaw(next)
    clearTimeout(menuTimer.current)
    menuTimer.current = setTimeout(() => void window.mine.screens.saveMenu(latestMenu.current), 250)
  }, [])

  /** The menu as it shows: every screen once, new ones at the end. */
  const menu = useMemo(() => arrangeMenu(screens ?? [], menuRaw), [screens, menuRaw])

  /** Move a row of the menu. Onto a screen it makes a new group of the two, and returns that group's id. */
  const moveInMenu = useCallback(
    (id: string, drop: Drop, groupName = 'New group'): string | null => {
      const now = arrangeMenu(latest.current, latestMenu.current)
      if (!canDrop(now, id, drop)) return null
      const gid = uid()
      changeMenu((m) => moveNode(m, id, drop, { id: gid, name: groupName }))
      return drop.where === 'into' && findNode(now, drop.target)?.kind === 'screen' ? gid : null
    },
    [changeMenu],
  )

  const shiftInMenu = useCallback((id: string, way: 'up' | 'down' | 'top' | 'bottom') => changeMenu((m) => shiftNode(m, id, way)), [changeMenu])

  /** A new, empty group at the end of the menu (or of a group). */
  const newGroup = useCallback(
    (name: string, inside?: string | null) => {
      const g: MenuGroup = { kind: 'group', id: uid(), name: name.trim().slice(0, 60) || 'New group', open: true, items: [] }
      changeMenu((m) => (inside ? editGroup(m, inside, (p) => ({ ...p, open: true, items: [...p.items, g] })) : [...m, g]))
      return g
    },
    [changeMenu],
  )

  const setGroup = useCallback(
    (id: string, patch: { name?: string; icon?: string | null; open?: boolean }) =>
      changeMenu((m) =>
        editGroup(m, id, (g) => {
          const next = { ...g }
          if (patch.name !== undefined) next.name = patch.name.trim().slice(0, 60) || g.name
          if (patch.icon === null) delete next.icon
          else if (patch.icon) next.icon = patch.icon
          if (patch.open !== undefined) next.open = patch.open
          return next
        }),
      ),
    [changeMenu],
  )

  /** Take a group away; what was in it stays where the group was. Returns a way to put it back. */
  const removeGroup = useCallback(
    (id: string) => {
      const before = arrangeMenu(latest.current, latestMenu.current)
      changeMenu((m) => ungroup(m, id))
      return () => changeMenu(() => before)
    },
    [changeMenu],
  )

  /** Put the menu back as it was. */
  const setMenu = useCallback((m: MenuNode[]) => changeMenu(() => m), [changeMenu])

  const touch = (s: Screen, patch: Partial<Screen>): Screen => ({
    ...s,
    ...patch,
    updatedAt: Date.now(),
  })

  const create = useCallback(
    (name?: string) => {
      const taken = (t: string) => latest.current.some((s) => s.name.toLowerCase() === t.toLowerCase())
      let title = name?.trim().slice(0, 60) ?? ''
      if (!title) {
        title = taken('Home') ? '' : 'Home'
        for (let k = latest.current.length + 1; !title; k++) if (!taken(`Workspace ${k}`)) title = `Workspace ${k}`
      }
      const s: Screen = {
        id: uid(),
        name: title,
        items: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      change((all) => [...all, s])
      window.mine.events.emit('screen.created')
      return s
    },
    [change],
  )

  /**
   * A copy of a screen, at the end of the group it's in: its widgets where they were, its folder, theme
   * and icon. Each widget is a new placement with its own instance, so per-placement state (a note)
   * starts fresh rather than changing on both screens at once.
   */
  const duplicate = useCallback(
    (id: string) => {
      const s = latest.current.find((x) => x.id === id)
      if (!s) return null
      const taken = new Set(latest.current.map((x) => x.name.toLowerCase()))
      const base = `${s.name.slice(0, 55)} copy`
      let name = base
      for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${base} ${k}`
      const now = Date.now()
      const items = s.items.map((i) => {
        const nid = uid()
        return { ...i, id: nid, props: { ...i.props, instance: nid } }
      })
      const copy: Screen = { ...s, id: uid(), name, items, createdAt: now, updatedAt: now }
      change((all) => [...all, copy])
      // into the original's group, then to the end of it
      moveInMenu(copy.id, { target: s.id, where: 'after' })
      shiftInMenu(copy.id, 'bottom')
      window.mine.events.emit('screen.created')
      return copy
    },
    [change, moveInMenu, shiftInMenu],
  )

  const rename = useCallback(
    (id: string, name: string) => change((all) => all.map((s) => (s.id === id ? touch(s, { name: name.trim().slice(0, 60) || s.name }) : s))),
    [change],
  )

  /** What a screen switches to when it opens. null clears one. */
  const setDefaults = useCallback(
    (id: string, patch: { folder?: string | null; theme?: string | null }) =>
      change((all) =>
        all.map((s) => {
          if (s.id !== id) return s
          const next = touch(s, {})
          for (const k of ['folder', 'theme'] as const) {
            if (patch[k] === null) delete next[k]
            else if (patch[k]) next[k] = patch[k]
          }
          return next
        }),
      ),
    [change],
  )

  /** A screen's icon in the menu. null clears it. */
  const setIcon = useCallback(
    (id: string, icon: string | null) =>
      change((all) =>
        all.map((s) => {
          if (s.id !== id) return s
          const next = touch(s, {})
          if (icon) next.icon = icon
          else delete next.icon
          return next
        }),
      ),
    [change],
  )

  /** Make a screen's channel a board or a conversation. undefined: back to going by what's on it. */
  const setKind = useCallback((id: string, kind: ScreenKind | undefined) => change((all) => all.map((s) => (s.id === id ? touch(s, { kind }) : s))), [change])

  /** Delete a screen; returns a way to put it back. */
  const remove = useCallback(
    (id: string) => {
      const at = latest.current.findIndex((s) => s.id === id)
      const gone = latest.current[at]
      change((all) => all.filter((s) => s.id !== id))
      if (gone) window.mine.events.emit('screen.removed')
      return () => gone && change((all) => (all.some((s) => s.id === id) ? all : [...all.slice(0, at), gone, ...all.slice(at)]))
    },
    [change],
  )

  /** Screens from an imported collection, renamed where a name's taken. */
  const addScreens = useCallback(
    (list: Screen[]) =>
      change((all) => {
        const taken = new Set(all.map((s) => s.name.toLowerCase()))
        const named = list.map((s) => {
          let name = s.name
          for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${s.name} ${k}`
          taken.add(name.toLowerCase())
          return { ...s, name }
        })
        return [...all, ...named]
      }),
    [change],
  )

  /** Screens from a backup, keeping their ids, placed in the menu where they were (groups and all). */
  const restore = useCallback(
    (list: Screen[], menu: MenuNode[]) => {
      if (!list.length && !menu.length) return
      addScreens(list)
      const ids = new Set(list.map((s) => s.id))
      changeMenu((m) => [...m.filter((n) => !(n.kind === 'screen' && ids.has(n.id))), ...menu])
    },
    [addScreens, changeMenu],
  )

  const setItems = useCallback(
    (id: string, items: ScreenItem[]) => change((all) => all.map((s) => (s.id === id ? touch(s, { items }) : s))),
    [change],
  )

  /** Put a widget on a screen at the first free spot, at its own size. */
  const addWidget = useCallback(
    (screenId: string, w: WidgetInfo, props?: Record<string, unknown>) => {
      const s = latest.current.find((x) => x.id === screenId)
      if (!s) return null
      const at = firstFree(s.items, w.size.w, w.size.h)
      const id = uid()
      // each placement gets its own instance key, so per-placement state (a note) stays separate
      const item: ScreenItem = {
        id,
        widget: w.id,
        ...at,
        w: w.size.w,
        h: w.size.h,
        props: { ...props, instance: props?.instance ?? id },
      }
      setItems(screenId, [...s.items, item])
      window.mine.events.emit('widget.added', { widget: w.source === 'native' ? w.id : 'own' })
      return item
    },
    [setItems],
  )

  const removeItem = useCallback(
    (screenId: string, itemId: string) => {
      const s = latest.current.find((x) => x.id === screenId)
      const item = s?.items.find((i) => i.id === itemId)
      if (!s || !item) return null
      setItems(
        screenId,
        s.items.filter((i) => i.id !== itemId),
      )
      window.mine.events.emit('widget.removed', { widget: item.widget.endsWith('.native') ? item.widget : 'own' })
      return item
    },
    [setItems],
  )

  return {
    screens,
    menu,
    latestMenu,
    moveInMenu,
    shiftInMenu,
    newGroup,
    setGroup,
    removeGroup,
    setMenu,
    setIcon,
    setKind,
    create,
    duplicate,
    rename,
    setDefaults,
    remove,
    addScreens,
    restore,
    setItems,
    addWidget,
    removeItem,
    latest,
  }
}

export type ScreensApi = ReturnType<typeof useScreens>
