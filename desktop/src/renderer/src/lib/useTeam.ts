import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { channelName, handleFor, HUES, MINE, MINE_AGENT, NO_TEAM, unused, type Channel, type DirectMessages, type Team, type TeamAgent } from '@shared/team'

// The person's agents and channels, kept in main (team.json) and edited here,
// the way screens are (useScreens.ts): changes apply at once and save a moment
// later. `latest` is always current, so several changes in a row see each other.
// A `workspace` here is a screen's id. Screens in the same group are one
// workspace to the person, so they share their agents: `spaceOf` says which.

const uid = (): string => crypto.randomUUID().replace(/-/g, '').slice(0, 12)

/** Where a conversation is, when it's a channel or direct messages rather than a chat. */
export type TalkPlace = {
  /** The screen it works on. */
  workspace: string
  /** "#releases", or the agent's name. */
  name: string
  channel?: Channel
  /** Who the direct messages are with. */
  agent?: TeamAgent
}

export type AgentFields = Partial<Pick<TeamAgent, 'name' | 'role' | 'instructions' | 'harness' | 'hue' | 'workspace'>>
export type ChannelFields = Partial<Pick<Channel, 'name' | 'topic' | 'agents'>>

export function useTeam(/** The workspace a screen is in, by its id. */ spaceOf: RefObject<(screen: string) => string>) {
  const [team, setTeam] = useState<Team | null>(null)
  const latest = useRef<Team>(NO_TEAM)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** There's a change that isn't on disk yet. */
  const waiting = useRef(false)

  const take = (t: Team) => {
    latest.current = t
    setTeam(t)
  }
  useEffect(() => {
    void window.mine.team.get().then(take)
    return window.mine.team.onChange(take)
  }, [])

  const save = () => {
    clearTimeout(timer.current)
    if (!waiting.current) return
    waiting.current = false
    void window.mine.team.save(latest.current)
  }
  useEffect(() => {
    window.addEventListener('beforeunload', save)
    return () => window.removeEventListener('beforeunload', save)
  }, [])

  const change = useCallback((fn: (t: Team) => Team) => {
    take(fn(latest.current))
    waiting.current = true
    clearTimeout(timer.current)
    timer.current = setTimeout(save, 250)
  }, [])

  const api = useMemo(() => {
    const channelsOf = (workspace: string) => latest.current.channels.filter((c) => c.workspace === workspace)
    const together = (a: string, b: string) => a === b || spaceOf.current(a) === spaceOf.current(b)
    /** The agents the person made that are in a screen's workspace. mine is always there as well. */
    const agentsOf = (workspace: string) => latest.current.agents.filter((a) => !a.workspace || together(a.workspace, workspace))
    /** The direct messages with an agent in a screen's workspace, if there have been any: its own first, else another screen's. */
    const dmIn = (workspace: string, agentId: string): DirectMessages | undefined => {
      const all = latest.current.dms.filter((d) => d.agent === agentId)
      return all.find((d) => d.workspace === workspace) ?? all.find((d) => together(d.workspace, workspace))
    }
    const agent = (id: string) => (id === MINE ? MINE_AGENT : latest.current.agents.find((a) => a.id === id))
    const channel = (id: string) => latest.current.channels.find((c) => c.id === id)

    return {
      channelsOf,
      agentsOf,
      agent,
      channel,
      dmIn,

      /** A screen's own conversation, made the first time. It goes by the screen's name. */
      ensure: (workspace: string, name: string): Channel => {
        const had = latest.current.channels.find((c) => c.main && c.workspace === workspace)
        if (had) return had
        const c: Channel = { id: uid(), workspace, name, main: true, agents: [], conversation: crypto.randomUUID(), createdAt: Date.now() }
        change((t) => ({ ...t, channels: [...t.channels, c] }))
        return c
      },

      /** A screen has a new name, so its channel does. */
      nameMain: (id: string, name: string) => change((t) => ({ ...t, channels: t.channels.map((c) => (c.id === id && c.main ? { ...c, name } : c)) })),

      /** Change a channel. A screen's own takes its name from the screen. */
      setChannel: (id: string, to: ChannelFields) =>
        change((t) => ({
          ...t,
          channels: t.channels.map((c) => {
            if (c.id !== id) return c
            const taken = new Set(t.channels.filter((x) => x.workspace === c.workspace && x.id !== id).map((x) => x.name))
            return {
              ...c,
              ...(!c.main && to.name !== undefined && channelName(to.name) ? { name: unused(channelName(to.name), taken) } : {}),
              ...(to.topic !== undefined ? { topic: to.topic.trim() || undefined } : {}),
              ...(to.agents ? { agents: to.agents } : {}),
            }
          }),
        })),

      /** Take a channel away; what was said stays in past conversations. Returns a way to put it back. */
      removeChannel: (id: string) => {
        const gone = channel(id)
        change((t) => ({ ...t, channels: t.channels.filter((c) => c.id !== id) }))
        return () => {
          if (gone) change((t) => (t.channels.some((c) => c.id === id) ? t : { ...t, channels: [...t.channels, gone] }))
        }
      },

      createAgent: (fields: AgentFields & { name: string }): TeamAgent => {
        const all = latest.current.agents
        const now = Date.now()
        const name = fields.name.trim()
        const a: TeamAgent = {
          id: uid(),
          name,
          handle: handleFor(name, all),
          role: fields.role?.trim() || undefined,
          instructions: fields.instructions?.trim() || undefined,
          harness: fields.harness,
          hue: fields.hue ?? HUES[all.length % HUES.length],
          workspace: fields.workspace,
          createdAt: now,
          updatedAt: now,
        }
        change((t) => ({ ...t, agents: [...t.agents, a] }))
        return a
      },

      setAgent: (id: string, to: AgentFields) =>
        change((t) => ({
          ...t,
          agents: t.agents.map((a) => {
            if (a.id !== id) return a
            const name = to.name?.trim() || a.name
            return {
              ...a,
              ...to,
              name,
              handle: name === a.name ? a.handle : handleFor(name, t.agents.filter((x) => x.id !== id)),
              role: ('role' in to ? to.role?.trim() : a.role) || undefined,
              instructions: ('instructions' in to ? to.instructions?.trim() : a.instructions) || undefined,
              updatedAt: Date.now(),
            }
          }),
        })),

      /** Take an agent away, out of every channel too. Returns a way to put them back. */
      removeAgent: (id: string) => {
        const before = latest.current
        const gone = before.agents.find((a) => a.id === id)
        change((t) => ({
          ...t,
          agents: t.agents.filter((a) => a.id !== id),
          channels: t.channels.map((c) => (c.agents.includes(id) ? { ...c, agents: c.agents.filter((x) => x !== id) } : c)),
        }))
        return () => {
          if (!gone) return
          const was = new Map(before.channels.map((c) => [c.id, c.agents]))
          change((t) => ({
            ...t,
            agents: t.agents.some((a) => a.id === id) ? t.agents : [...t.agents, gone],
            channels: t.channels.map((c) => (was.get(c.id)?.includes(id) && !c.agents.includes(id) ? { ...c, agents: [...c.agents, id] } : c)),
          }))
        }
      },

      /** The conversation with one agent in a screen's workspace, begun there the first time. */
      dmWith: (workspace: string, agentId: string): DirectMessages => {
        const had = dmIn(workspace, agentId)
        if (had) return had
        const d = { workspace, agent: agentId, conversation: crypto.randomUUID() }
        change((t) => ({ ...t, dms: [...t.dms, d] }))
        return d
      },

      /** The channel or direct messages a conversation is. null: it's a chat. */
      placeOf: (conversation: string): TalkPlace | null => {
        const c = latest.current.channels.find((x) => x.conversation === conversation)
        if (c) return { workspace: c.workspace, name: `#${c.name}`, channel: c }
        const d = latest.current.dms.find((x) => x.conversation === conversation)
        const a = d && agent(d.agent)
        return d && a ? { workspace: d.workspace, name: a.name, agent: a } : null
      },

      /**
       * A screen was deleted: what was said on it goes too, and so do its
       * agents, unless another screen of its workspace (`heir`) is there to
       * keep them. Returns a way to put it all back.
       */
      dropScreen: (workspace: string, heir?: string) => {
        const gone = latest.current
        change((t) => ({
          agents: heir ? t.agents.map((a) => (a.workspace === workspace ? { ...a, workspace: heir } : a)) : t.agents.filter((a) => a.workspace !== workspace),
          channels: t.channels.filter((c) => c.workspace !== workspace),
          dms: t.dms.filter((d) => d.workspace !== workspace),
        }))
        return () => {
          const was = gone.agents.filter((a) => a.workspace === workspace)
          change((t) => ({
            agents: [...t.agents.map((a) => (was.some((x) => x.id === a.id) ? { ...a, workspace } : a)), ...was.filter((a) => !t.agents.some((x) => x.id === a.id))],
            channels: [...t.channels, ...gone.channels.filter((c) => c.workspace === workspace && !t.channels.some((x) => x.id === c.id))],
            dms: [...t.dms, ...gone.dms.filter((d) => d.workspace === workspace && !t.dms.some((x) => x.conversation === d.conversation))],
          }))
        }
      },
    }
  }, [change])

  return { team, ...api }
}

export type TeamApi = ReturnType<typeof useTeam>
