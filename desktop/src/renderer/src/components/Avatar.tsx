import { User } from 'lucide-react'
import { MINE } from '@shared/team'
import { cn } from '@/lib/utils'

/** An agent's picture: their initials on their own colour. mine wears its mark. */
export function Avatar({ id, name, hue, className }: { id: string; name: string; hue: number; className?: string }) {
  if (id === MINE)
    return (
      <span aria-hidden="true" className={cn('grid size-9 shrink-0 place-items-center rounded-[28%] bg-solid text-solid-icon', className)}>
        <svg viewBox="0 0 32 32" className="size-[66%]">
          <circle cx="16" cy="16" r="9.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <circle cx="16" cy="16" r="5" fill="currentColor" />
        </svg>
      </span>
    )
  const words = name.trim().split(/[\s-]+/).filter(Boolean)
  const initials = (words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...(words[0] ?? '?')].slice(0, 2).join('')).toUpperCase()
  return (
    <span
      aria-hidden="true"
      className={cn('grid size-9 shrink-0 place-items-center rounded-[28%] text-[0.8125rem] leading-none font-bold select-none', className)}
      // the same in light and dark: a mid tone, with its own dark ink on it
      style={{ background: `oklch(0.8 0.11 ${hue})`, color: `oklch(0.28 0.07 ${hue})` }}
    >
      {initials}
    </span>
  )
}

/** The person's own. */
export function YourAvatar({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('grid size-9 shrink-0 place-items-center rounded-[28%] bg-paper-3 text-ink', className)}>
      <User className="size-[52%]" strokeWidth={2} />
    </span>
  )
}
