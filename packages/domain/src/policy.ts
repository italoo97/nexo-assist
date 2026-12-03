import type { Priority, TicketStatus } from './ticket'

export const REOPEN_WINDOW_DAYS = 7
/** Below this, the agent does not act on its own reading of the message. */
export const CONFIDENCE_THRESHOLD = 0.6

export function canReopen(
  t: { status: TicketStatus; resolvedAt: string | Date | null },
  now: Date,
): boolean {
  if (t.status !== 'resolved' || !t.resolvedAt) return false
  return now.getTime() - new Date(t.resolvedAt).getTime() <= REOPEN_WINDOW_DAYS * 86_400_000
}

export type HandoffReason = 'user_request' | 'critical' | 'low_confidence' | 'overdue'

export interface HandoffInput {
  userAsked: boolean
  confidence: number
  priority?: Priority | undefined
  overdue?: boolean | undefined
}

/**
 * Anexo A transfer rules. Overdue tickets get an *offer* (prototype, screen 3);
 * the rest transfer right away.
 */
export function handoffDecision(
  i: HandoffInput,
): { mode: 'transfer' | 'offer'; reason: HandoffReason } | null {
  if (i.userAsked) return { mode: 'transfer', reason: 'user_request' }
  if (i.priority === 'critical') return { mode: 'transfer', reason: 'critical' }
  if (i.confidence < CONFIDENCE_THRESHOLD) return { mode: 'transfer', reason: 'low_confidence' }
  if (i.overdue) return { mode: 'offer', reason: 'overdue' }
  return null
}
