import { labels, type Priority, type TicketStatus } from '@nexo/domain'

const priorityDot: Record<Priority, string> = {
  critical: 'bg-danger',
  high: 'bg-warning',
  medium: 'bg-primary',
  low: 'bg-ink-3',
}
const statusTone: Record<TicketStatus, string> = {
  awaiting_analyst: 'bg-warning-soft text-warning-text',
  in_progress: 'bg-primary-soft text-primary-text',
  approved: 'bg-success-soft text-success-text',
  resolved: 'bg-success-soft text-success-text',
  closed: 'bg-desk text-ink-3',
}

export function PriorityLabel({ priority }: { priority: Priority }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`size-1.5 rounded-full ${priorityDot[priority]}`} />
      {labels.priority[priority]}
    </span>
  )
}

export function StatusBadge({ status }: { status: TicketStatus }) {
  return (
    <span
      className={`rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusTone[status]}`}
    >
      {labels.status[status]}
    </span>
  )
}

const TZ = 'America/Sao_Paulo'
export const fmtDate = (iso: string) =>
  new Date(iso)
    .toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: 'short' })
    .replace('.', '')
export const fmtDateTime = (iso: string) => `${fmtDate(iso)}, ${fmtTime(iso)}`
export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
export function fmtDue(iso: string) {
  const d = new Date(iso)
  const today =
    new Date().toLocaleDateString('pt-BR', { timeZone: TZ }) ===
    d.toLocaleDateString('pt-BR', { timeZone: TZ })
  return today ? `até ${fmtTime(iso)}` : `até ${fmtDate(iso)}, ${fmtTime(iso)}`
}
export function ago(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (days <= 0) return 'hoje'
  return days === 1 ? 'há 1 dia' : `há ${days} dias`
}
