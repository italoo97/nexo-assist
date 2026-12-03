import { describe, expect, it } from 'vitest'
import { canReopen, classifyPriority, dueAt, handoffDecision, isOverdue } from './index'

// 2026-12-02 is a Wednesday. Times below are Brasília (-03:00).
const brt = (s: string) => new Date(`${s}-03:00`)

describe('SLA in business hours (Mon-Fri, 8h-18h)', () => {
  it.each([
    ['high, same day', 'high', '2026-12-02T10:00', '2026-12-02T14:00'],
    ['high, rolls into next morning', 'high', '2026-12-02T16:00', '2026-12-03T10:00'],
    ['high, Friday evening skips the weekend', 'high', '2026-12-04T17:00', '2026-12-07T11:00'],
    ['high, opened on Saturday', 'high', '2026-12-05T10:00', '2026-12-07T12:00'],
    ['high, opened before 8h', 'high', '2026-12-02T06:30', '2026-12-02T12:00'],
    ['medium = 3 business days', 'medium', '2026-12-02T10:00', '2026-12-07T10:00'],
    ['low = 5 business days', 'low', '2026-12-02T10:00', '2026-12-09T10:00'],
    ['critical is wall clock (24h on-call)', 'critical', '2026-12-05T03:00', '2026-12-05T04:00'],
  ] as const)('%s', (_, priority, from, expected) => {
    expect(dueAt(priority, brt(from))).toEqual(brt(expected))
  })

  it('flags an open medium ticket untouched for 6 days as overdue (Anexo B, INC-20311)', () => {
    const t = {
      priority: 'medium',
      status: 'awaiting_analyst',
      updatedAt: '2026-11-26T13:00:00Z',
    } as const
    expect(isOverdue(t, brt('2026-12-02T10:00'))).toBe(true)
    expect(isOverdue({ ...t, status: 'resolved' }, brt('2026-12-02T10:00'))).toBe(false)
  })
})

describe('priority matrix (impact x urgency)', () => {
  it.each([
    [{ type: 'INC', affected: 'team', blocked: true, deadlineToday: false }, 'critical'],
    [{ type: 'INC', affected: 'company', blocked: true, deadlineToday: false }, 'critical'],
    [{ type: 'INC', affected: 'me', blocked: true, deadlineToday: false }, 'high'],
    [{ type: 'INC', affected: 'me', blocked: false, deadlineToday: true }, 'high'],
    [{ type: 'INC', affected: 'team', blocked: false, deadlineToday: false }, 'medium'],
    [{ type: 'REQ', affected: 'me', blocked: false, deadlineToday: false }, 'low'],
    [{ type: 'REQ', affected: 'me', blocked: false, deadlineToday: true }, 'high'],
  ] as const)('%o -> %s', (input, expected) => {
    expect(classifyPriority(input).priority).toBe(expected)
  })
})

describe('service desk policy', () => {
  const now = brt('2026-12-02T10:00')
  it('reopens only tickets resolved within 7 days', () => {
    expect(canReopen({ status: 'resolved', resolvedAt: '2026-11-28T10:00:00Z' }, now)).toBe(true)
    expect(canReopen({ status: 'resolved', resolvedAt: '2026-11-20T10:00:00Z' }, now)).toBe(false)
    expect(canReopen({ status: 'in_progress', resolvedAt: null }, now)).toBe(false)
  })

  it('transfers on request, critical or low confidence, and only offers on overdue', () => {
    expect(handoffDecision({ userAsked: true, confidence: 0.9 })).toEqual({
      mode: 'transfer',
      reason: 'user_request',
    })
    expect(
      handoffDecision({ userAsked: false, confidence: 0.9, priority: 'critical' })?.reason,
    ).toBe('critical')
    expect(handoffDecision({ userAsked: false, confidence: 0.4 })?.reason).toBe('low_confidence')
    expect(handoffDecision({ userAsked: false, confidence: 0.9, overdue: true })).toEqual({
      mode: 'offer',
      reason: 'overdue',
    })
    expect(handoffDecision({ userAsked: false, confidence: 0.9, priority: 'high' })).toBeNull()
  })
})
