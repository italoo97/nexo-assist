import type { Priority, TicketStatus } from './ticket'
import { isOpen } from './ticket'

// ponytail: fixed UTC-3 (Brazil has had no DST since 2019) and no holiday calendar.
// Upgrade path: an Intl-based tz conversion + a holidays table if the desk adds them.
const OFFSET_MS = -3 * 3_600_000
const OPEN_HOUR = 8
const CLOSE_HOUR = 18
const HOURS_PER_DAY = CLOSE_HOUR - OPEN_HOUR

export const SLA: Record<Priority, { hours: number; business: boolean; label: string }> = {
  critical: { hours: 1, business: false, label: '1 hora' }, // 24h on-call (help center article)
  high: { hours: 4, business: true, label: '4 horas úteis' },
  medium: { hours: 3 * HOURS_PER_DAY, business: true, label: '3 dias úteis' },
  low: { hours: 5 * HOURS_PER_DAY, business: true, label: '5 dias úteis' },
}

/** Adds hours counted only Mon-Fri, 8h-18h, Brasília time. */
export function addBusinessHours(from: Date, hours: number): Date {
  let t = new Date(from.getTime() + OFFSET_MS) // local wall clock, read via UTC getters
  let remainingMin = hours * 60
  while (remainingMin > 0) {
    const day = t.getUTCDay()
    const hour = t.getUTCHours() + t.getUTCMinutes() / 60 + t.getUTCSeconds() / 3600
    if (day === 0 || day === 6 || hour >= CLOSE_HOUR) {
      t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1, OPEN_HOUR))
      continue
    }
    if (hour < OPEN_HOUR) {
      t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), OPEN_HOUR))
      continue
    }
    const step = Math.min((CLOSE_HOUR - hour) * 60, remainingMin)
    t = new Date(t.getTime() + step * 60_000)
    remainingMin -= step
  }
  return new Date(t.getTime() - OFFSET_MS)
}

/** The deadline applies to the first response and to every update (Anexo A). */
export function dueAt(priority: Priority, lastUpdate: Date): Date {
  const { hours, business } = SLA[priority]
  return business
    ? addBusinessHours(lastUpdate, hours)
    : new Date(lastUpdate.getTime() + hours * 3_600_000)
}

export function isOverdue(
  t: { priority: Priority; status: TicketStatus; updatedAt: string | Date },
  now: Date,
): boolean {
  return isOpen(t) && now > dueAt(t.priority, new Date(t.updatedAt))
}
