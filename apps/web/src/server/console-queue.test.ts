import { describe, expect, it } from 'vitest'
import { inTab, needsAttention, type QueueEntry, sortQueue, tabCounts } from './console-queue'

const me = 'a-rafael'
const c = (id: string, x: Partial<QueueEntry>) => ({
  id,
  mode: 'agent' as const,
  analystId: null,
  updatedAt: '2026-12-03T10:00:00Z',
  waitingSince: null,
  unread: 0,
  ...x,
})

describe('analyst queue', () => {
  const items = [
    c('recent-agent', { updatedAt: '2026-12-03T10:30:00Z' }),
    c('waiting-5min', { mode: 'waiting_analyst', waitingSince: '2026-12-03T10:25:00Z', unread: 1 }),
    c('mine-answered', { mode: 'analyst', analystId: me, updatedAt: '2026-12-03T10:20:00Z' }),
    c('waiting-30min', {
      mode: 'waiting_analyst',
      waitingSince: '2026-12-03T10:00:00Z',
      unread: 3,
    }),
    c('mine-unread', {
      mode: 'analyst',
      analystId: me,
      unread: 2,
      updatedAt: '2026-12-03T09:00:00Z',
    }),
    c('closed', { mode: 'closed' }),
  ]

  it('puts the longest wait on top, then my unanswered chats, then the rest by activity', () => {
    expect(sortQueue(items, me).map((i) => i.id)).toEqual([
      'waiting-30min',
      'waiting-5min',
      'mine-unread',
      'recent-agent',
      'mine-answered',
      'closed',
    ])
  })

  it('highlights what needs a person, like an unread chat', () => {
    const attention = items.filter((i) => needsAttention(i, me)).map((i) => i.id)
    expect(attention).toEqual(['waiting-5min', 'waiting-30min', 'mine-unread'])
    // someone else's conversation never shows as mine to answer
    expect(needsAttention(c('x', { mode: 'analyst', analystId: 'a-juliana', unread: 4 }), me)).toBe(
      false,
    )
  })

  it('splits conversations into tabs', () => {
    expect(tabCounts(items, me)).toEqual({ waiting: 2, mine: 2, agent: 1, closed: 1, all: 6 })
    expect(inTab(c('x', { mode: 'analyst', analystId: 'a-juliana' }), 'mine', me)).toBe(false)
  })
})
