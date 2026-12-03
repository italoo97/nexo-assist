import {
  Affected,
  Category,
  type HandoffReason,
  type Priority,
  type SupportTeam,
  type Ticket,
  type TicketDraft,
  TicketType,
} from '@nexo/domain'
import type { Article } from '@nexo/ticket-client'
import { z } from 'zod'

export const Intent = z.enum([
  'question', // wants information / how-to
  'ticket_status', // asks about an existing ticket
  'add_info', // adds information to an existing ticket
  'new_issue', // reports a problem or requests something
  'confirm', // agrees with what the agent proposed
  'cancel', // gives up on what the agent proposed
  'edit', // wants to change the draft
  'talk_to_human', // asks for an analyst
  'out_of_scope', // HR, finance, facilities...
  'greeting', // hello, thanks, small talk
  'unclear',
])
export type Intent = z.infer<typeof Intent>

export const IssueFields = z.object({
  title: z.string().describe('Título curto e específico, até 80 caracteres'),
  description: z
    .string()
    .describe('Descrição para o analista: sintoma, desde quando, o que já tentou, contexto'),
  type: TicketType.describe(
    'INC = algo parou ou não funciona; REQ = pedido de acesso, equipamento ou software',
  ),
  category: Category,
  affected: Affected.nullable().describe('Quem é afetado; null se o funcionário não disse'),
  blocked: z
    .boolean()
    .nullable()
    .describe('true se está impedido de trabalhar, false se há alternativa, null se não disse'),
  deadlineToday: z
    .boolean()
    .nullable()
    .describe('true se há compromisso hoje em risco, null se não disse'),
})
export type IssueFields = z.infer<typeof IssueFields>

/** What the model understood from one message. It never decides what to do. */
export const Understanding = z.object({
  intent: Intent,
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe('Quão seguro você está da intenção e dos campos, de 0 a 1'),
  reason: z.string().describe('Por que você entendeu assim, em uma frase'),
  ticketId: z
    .string()
    .nullable()
    .describe(
      'Chamado da lista do funcionário a que a mensagem se refere, ou que trata do mesmo problema',
    ),
  kbArticleId: z
    .string()
    .nullable()
    .describe(
      'Artigo candidato que resolve o caso NA SITUAÇÃO do funcionário; null se nenhum se aplica',
    ),
  infoText: z
    .string()
    .nullable()
    .describe('Para add_info: a informação nova, reescrita de forma clara'),
  issue: IssueFields.nullable().describe(
    'Para new_issue/edit: os campos do chamado, atualizados com a conversa',
  ),
  caseSummary: z.string().describe('Resumo do caso para um analista, em até 2 frases'),
})
export type Understanding = z.infer<typeof Understanding>

/** Structured input from the chat's quick buttons: no model needed to understand these. */
export type UserAction =
  | { kind: 'confirm' }
  | { kind: 'cancel' }
  | { kind: 'edit' }
  | { kind: 'handoff' }
  | { kind: 'add_info' }
  | { kind: 'kb_not_solved' }
  | { kind: 'select_ticket'; ticketId: string }
  | { kind: 'answer_affected'; value: Affected | 'unknown' }
  | { kind: 'answer_urgency'; value: 'blocked' | 'deadline' | 'workaround' }

/** Where the conversation stands between turns. Persisted with the conversation. */
export type Pending =
  | { kind: 'kb_suggested'; issue: IssueFields | null; articleId: string }
  | { kind: 'collect'; issue: IssueFields; asking: 'affected' | 'urgency' }
  | {
      kind: 'confirm_create'
      issue: IssueFields
      draft: TicketDraft
      priorityReason: string
      editing: boolean
    }
  | {
      kind: 'select_ticket'
      purpose: 'status' | 'add_info'
      ticketIds: string[]
      text: string | null
    }
  | { kind: 'await_info'; ticketId: string }
  | { kind: 'confirm_comment'; ticketId: string; text: string }
  | { kind: 'confirm_reopen'; ticketId: string; text: string }
  | { kind: 'offer_transfer'; ticketId: string; reason: HandoffReason }
  /** The agent already asked the employee to rephrase once. */
  | { kind: 'clarifying' }

export interface QuickReply {
  label: string
  action: UserAction
}

export type Decision =
  | { action: 'answer_kb'; articleId: string }
  | { action: 'kb_miss' }
  | { action: 'show_ticket'; ticketId: string; overdue: boolean; dueAt: string }
  | { action: 'select_ticket'; ticketIds: string[] }
  | { action: 'no_tickets' }
  | { action: 'ticket_not_found'; ticketId: string }
  | { action: 'ticket_closed'; ticketId: string }
  | { action: 'ask'; field: 'affected' | 'urgency' | 'info' | 'edit' }
  | { action: 'propose_draft'; draft: TicketDraft; priorityReason: string; dueAt: string }
  /** `handoff`: critical tickets go straight to an analyst once created (Anexo A). */
  | { action: 'create_ticket'; draft: TicketDraft; handoff: boolean }
  | { action: 'propose_comment'; ticketId: string; text: string; duplicate: boolean }
  | { action: 'add_comment'; ticketId: string; text: string }
  | { action: 'propose_reopen'; ticketId: string; text: string }
  | { action: 'reopen'; ticketId: string; text: string }
  | {
      action: 'transfer'
      reason: HandoffReason
      team: SupportTeam
      summary: string
      ticketId: string | null
    }
  | { action: 'offer_transfer'; reason: HandoffReason; ticketId: string }
  | { action: 'redirect' }
  | { action: 'smalltalk' }
  | { action: 'clarify' }
  | { action: 'cancelled' }
  | { action: 'service_unavailable' }
  | { action: 'action_failed'; attempted: string }

export interface Decided {
  decision: Decision
  /** Which service-desk rule drove the decision, in plain Portuguese, for the trace. */
  rule: string
  pending: Pending | null
  quickReplies: QuickReply[]
}

export interface DecideInput {
  now: Date
  pending: Pending | null
  action: UserAction | null
  understanding: Understanding
  /** All tickets of the logged-in employee (never anyone else's). */
  tickets: Ticket[]
  articles: Article[]
}

export type { Priority }
