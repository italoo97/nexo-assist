import { z } from 'zod'

export const TicketType = z.enum(['INC', 'REQ'])
export const Category = z.enum(['access', 'network_vpn', 'hardware', 'software', 'email', 'other'])
export const Priority = z.enum(['critical', 'high', 'medium', 'low'])
export const TicketStatus = z.enum([
  'awaiting_analyst',
  'in_progress',
  'approved',
  'resolved',
  'closed',
])
export const Affected = z.enum(['me', 'team', 'company'])
export const SupportTeam = z.enum(['N1', 'N2'])

export type TicketType = z.infer<typeof TicketType>
export type Category = z.infer<typeof Category>
export type Priority = z.infer<typeof Priority>
export type TicketStatus = z.infer<typeof TicketStatus>
export type Affected = z.infer<typeof Affected>
export type SupportTeam = z.infer<typeof SupportTeam>

export const Ticket = z.object({
  id: z.string(), // INC-20311 / REQ-10442
  type: TicketType,
  title: z.string().min(5).max(120),
  description: z.string().min(10).max(4000),
  category: Category,
  priority: Priority,
  affected: Affected,
  status: TicketStatus,
  requesterId: z.string(),
  assignedTeam: SupportTeam.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(), // SLA clock restarts on every update (Anexo A)
  resolvedAt: z.iso.datetime().nullable(),
})
export type Ticket = z.infer<typeof Ticket>

/** What the agent proposes and the employee confirms before anything is written. */
export const TicketDraft = Ticket.pick({
  type: true,
  title: true,
  description: true,
  category: true,
  priority: true,
  affected: true,
})
export type TicketDraft = z.infer<typeof TicketDraft>

export const OPEN_STATUSES: readonly TicketStatus[] = [
  'awaiting_analyst',
  'in_progress',
  'approved',
]
export const isOpen = (t: Pick<Ticket, 'status'>) => OPEN_STATUSES.includes(t.status)

export const labels = {
  type: { INC: 'Incidente', REQ: 'Requisição' },
  category: {
    access: 'Acesso',
    network_vpn: 'Rede e VPN',
    hardware: 'Hardware',
    software: 'Software',
    email: 'E-mail',
    other: 'Outros',
  },
  priority: { critical: 'Crítica', high: 'Alta', medium: 'Média', low: 'Baixa' },
  status: {
    awaiting_analyst: 'Aguardando analista',
    in_progress: 'Em andamento',
    approved: 'Aprovado',
    resolved: 'Resolvido',
    closed: 'Encerrado',
  },
  affected: { me: 'Somente você', team: 'Sua equipe', company: 'Toda a empresa' },
} as const satisfies Record<string, Record<string, string>>
