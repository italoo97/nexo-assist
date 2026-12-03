import { labels, type Ticket } from '@nexo/domain'

const TZ = 'America/Sao_Paulo'
const sameDay = (a: Date, b: Date) =>
  a.toLocaleDateString('pt-BR', { timeZone: TZ }) ===
  b.toLocaleDateString('pt-BR', { timeZone: TZ })

/** "13:43" today, "04/12 10:00" otherwise. */
export function formatDue(iso: string, now: Date): string {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
  return sameDay(d, now)
    ? time
    : `${d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' })} ${time}`
}

export function daysSince(iso: string, now: Date): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000)
}

/** Compact one-line view of a ticket for prompts (keeps the context, and the bill, small). */
export const ticketLine = (t: Ticket, now: Date) =>
  `${t.id} | ${t.title} | ${labels.category[t.category]} | ${labels.status[t.status]} | atualizado há ${daysSince(t.updatedAt, now)} dia(s)`
