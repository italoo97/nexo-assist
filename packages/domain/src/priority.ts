import type { Affected, Priority, TicketType } from './ticket'

export interface PriorityInput {
  type: TicketType
  affected: Affected
  /** The problem stops work entirely (no workaround). */
  blocked: boolean
  /** A same-day commitment is at risk (meeting, deadline). */
  deadlineToday: boolean
}

export interface PriorityDecision {
  priority: Priority
  reason: string
}

/** Anexo A: priority = impact (how many are affected) x urgency (commitment at risk). */
export function classifyPriority(i: PriorityInput): PriorityDecision {
  if (i.affected !== 'me' && i.blocked) {
    return { priority: 'critical', reason: 'Parado para uma equipe ou para a empresa' }
  }
  if (i.blocked) return { priority: 'high', reason: 'Impede você de trabalhar' }
  if (i.deadlineToday) return { priority: 'high', reason: 'Há um compromisso hoje em risco' }
  if (i.type === 'INC') return { priority: 'medium', reason: 'Atrapalha, mas há alternativa' }
  return { priority: 'low', reason: 'Pedido sem urgência' }
}
