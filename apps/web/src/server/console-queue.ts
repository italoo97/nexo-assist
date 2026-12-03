/**
 * The analyst's queue: which tab a conversation belongs to, which ones need a person,
 * and in what order. Pure functions, so the rules are tested without a database.
 */

export type ConsoleTab = 'waiting' | 'mine' | 'agent' | 'closed' | 'all'
export const CONSOLE_TABS: ConsoleTab[] = ['waiting', 'mine', 'agent', 'closed', 'all']

export interface QueueEntry {
  mode: 'agent' | 'waiting_analyst' | 'analyst' | 'closed'
  analystId: string | null
  updatedAt: Date | string
  /** When the conversation was handed off to a person (ISO). */
  waitingSince: string | null
  /** Employee messages after the last reply from the agent or an analyst. */
  unread: number
}

export function inTab(c: QueueEntry, tab: ConsoleTab, me: string): boolean {
  switch (tab) {
    case 'waiting':
      return c.mode === 'waiting_analyst'
    case 'mine':
      return c.mode === 'analyst' && c.analystId === me
    case 'agent':
      return c.mode === 'agent'
    case 'closed':
      return c.mode === 'closed'
    case 'all':
      return true
  }
}

/** Like an unread WhatsApp chat: nobody took it yet, or it is mine and the employee is waiting on me. */
export function needsAttention(c: QueueEntry, me: string): boolean {
  return (
    c.mode === 'waiting_analyst' || (c.mode === 'analyst' && c.analystId === me && c.unread > 0)
  )
}

const time = (d: Date | string | null) => (d ? new Date(d).getTime() : 0)

/**
 * Waiting conversations first, longest wait on top (a fair queue: first come, first served).
 * Then the ones that need me, then everything else by most recent activity.
 */
export function sortQueue<T extends QueueEntry>(items: T[], me: string): T[] {
  const rank = (c: T) => (c.mode === 'waiting_analyst' ? 0 : needsAttention(c, me) ? 1 : 2)
  return [...items].sort((a, b) => {
    const r = rank(a) - rank(b)
    if (r !== 0) return r
    if (rank(a) === 0)
      return time(a.waitingSince ?? a.updatedAt) - time(b.waitingSince ?? b.updatedAt)
    return time(b.updatedAt) - time(a.updatedAt)
  })
}

export function tabCounts(items: QueueEntry[], me: string): Record<ConsoleTab, number> {
  return Object.fromEntries(
    CONSOLE_TABS.map((t) => [t, items.filter((c) => inTab(c, t, me)).length]),
  ) as Record<ConsoleTab, number>
}
