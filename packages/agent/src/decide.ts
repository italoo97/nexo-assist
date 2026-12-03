import {
  type Affected,
  CONFIDENCE_THRESHOLD,
  canReopen,
  classifyPriority,
  dueAt,
  type HandoffReason,
  handoffDecision,
  isOpen,
  isOverdue,
  labels,
  type Ticket,
  type TicketDraft,
} from '@nexo/domain'
import type {
  Decided,
  DecideInput,
  Decision,
  IssueFields,
  Pending,
  QuickReply,
  UserAction,
} from './types'

/** Rule labels shown in the trace ("why did the agent do this?"). */
const RULE = {
  userRequest: 'Transferência: o funcionário pediu um analista',
  lowConfidence: `Transferência: confiança abaixo de ${CONFIDENCE_THRESHOLD * 100}%`,
  critical: 'Transferência: prioridade crítica',
  overdue: 'Chamado vencido: oferecer um analista',
  scope: 'Escopo: apenas assuntos de TI',
  kb: 'Central de ajuda primeiro: dúvida resolvida sem fila',
  duplicate: 'Sem duplicidade: já existe chamado aberto sobre o mesmo problema',
  reopen: 'Chamado resolvido há até 7 dias pode ser reaberto',
  confirmFirst: 'Abertura: só cria ou atualiza depois da confirmação',
  required: 'Abertura: todo chamado precisa de quem é afetado e da urgência',
  privacy: 'Privacidade: só chamados do próprio funcionário',
} as const

const QR = {
  confirmDraft: [
    { label: 'Confirmar', action: { kind: 'confirm' } },
    { label: 'Editar', action: { kind: 'edit' } },
    { label: 'Cancelar', action: { kind: 'cancel' } },
  ],
  yesNo: [
    { label: 'Sim, confirmar', action: { kind: 'confirm' } },
    { label: 'Cancelar', action: { kind: 'cancel' } },
  ],
  affected: [
    { label: 'Só eu', action: { kind: 'answer_affected', value: 'me' } },
    { label: 'Minha equipe', action: { kind: 'answer_affected', value: 'team' } },
    { label: 'Toda a empresa', action: { kind: 'answer_affected', value: 'company' } },
    { label: 'Não sei', action: { kind: 'answer_affected', value: 'unknown' } },
  ],
  urgency: [
    {
      label: 'Estou parado, não consigo trabalhar',
      action: { kind: 'answer_urgency', value: 'blocked' },
    },
    { label: 'Tenho um compromisso hoje', action: { kind: 'answer_urgency', value: 'deadline' } },
    {
      label: 'Consigo trabalhar de outro jeito',
      action: { kind: 'answer_urgency', value: 'workaround' },
    },
  ],
  overdue: [
    { label: 'Falar com um analista', action: { kind: 'handoff' } },
    { label: 'Adicionar informação', action: { kind: 'add_info' } },
    { label: 'Não, obrigado', action: { kind: 'cancel' } },
  ],
  kbFollowUp: [{ label: 'Não resolveu, abrir chamado', action: { kind: 'kb_not_solved' } }],
} satisfies Record<string, QuickReply[]>

const out = (
  decision: Decision,
  rule: string,
  pending: Pending | null = null,
  quickReplies: QuickReply[] = [],
): Decided => ({
  decision,
  rule,
  pending,
  quickReplies,
})

/**
 * The policy layer. The model only *understands* the message; every action and every
 * service-desk rule (Anexo A) is applied here, in plain tested code.
 */
export function decide(i: DecideInput): Decided {
  const { understanding: u, pending, action } = i

  if (action?.kind === 'handoff' || u.intent === 'talk_to_human') {
    return transfer(i, 'user_request', RULE.userRequest, pendingTicketId(pending) ?? u.ticketId)
  }

  if (pending) {
    const continued = continuePending(i, pending, action)
    if (continued) return continued
  }

  if (action) return out({ action: 'clarify' }, 'Opção sem contexto ativo') // stale button

  // Not sure what the employee wants: ask to rephrase once, then hand off (Anexo A).
  const lowConfidence = handoffDecision({ userAsked: false, confidence: u.confidence }) !== null
  if (u.intent === 'unclear' || (lowConfidence && u.intent !== 'greeting')) {
    return pending?.kind === 'clarifying'
      ? transfer(i, 'low_confidence', RULE.lowConfidence, u.ticketId)
      : out({ action: 'clarify' }, 'Sem segurança sobre o pedido: pedir para reformular uma vez', {
          kind: 'clarifying',
        })
  }

  switch (u.intent) {
    case 'out_of_scope':
      return out({ action: 'redirect' }, RULE.scope)
    case 'greeting':
      return out({ action: 'smalltalk' }, 'Saudação: sem ação')
    case 'question':
      if (u.kbArticleId && i.articles.some((a) => a.id === u.kbArticleId)) {
        return out({ action: 'answer_kb', articleId: u.kbArticleId }, RULE.kb)
      }
      return out({ action: 'kb_miss' }, 'Nenhum artigo da central se aplica')
    case 'ticket_status':
      return ticketStatus(i)
    case 'add_info':
      return addInfo(i, u.ticketId, u.infoText)
    case 'new_issue':
      return u.issue
        ? newIssue(i, u.issue)
        : out({ action: 'clarify' }, 'Faltam detalhes do problema')
    default:
      return out({ action: 'clarify' }, 'Intenção não reconhecida', { kind: 'clarifying' })
  }
}

function continuePending(i: DecideInput, p: Pending, action: UserAction | null): Decided | null {
  const u = i.understanding
  const yes = action?.kind === 'confirm' || (!action && u.intent === 'confirm')
  const no = action?.kind === 'cancel' || (!action && u.intent === 'cancel')

  if (no) return out({ action: 'cancelled' }, 'Funcionário cancelou')

  switch (p.kind) {
    case 'kb_suggested':
      if (action?.kind === 'kb_not_solved' || (!action && u.intent === 'new_issue' && u.issue)) {
        const issue = u.issue ?? p.issue
        return issue
          ? collectOrDraft(i, issue)
          : out({ action: 'ask', field: 'info' }, 'Faltam detalhes do problema')
      }
      return null
    case 'collect': {
      const issue = { ...p.issue }
      if (action?.kind === 'answer_affected')
        issue.affected = action.value === 'unknown' ? 'me' : action.value
      else if (action?.kind === 'answer_urgency') {
        issue.blocked = action.value === 'blocked'
        issue.deadlineToday = action.value === 'deadline'
      } else if (!action && u.issue) Object.assign(issue, withoutNulls(u.issue))
      else return null
      return collectOrDraft(i, issue)
    }
    case 'confirm_create':
      if (yes) {
        const handoff =
          handoffDecision({ userAsked: false, confidence: 1, priority: p.draft.priority })
            ?.reason === 'critical'
        return out(
          { action: 'create_ticket', draft: p.draft, handoff },
          handoff ? `${RULE.confirmFirst} · ${RULE.critical}` : RULE.confirmFirst,
        )
      }
      if (action?.kind === 'edit')
        return out({ action: 'ask', field: 'edit' }, 'Funcionário quer editar o rascunho', {
          ...p,
          editing: true,
        })
      if (!action && u.issue && (p.editing || u.intent === 'edit')) {
        return collectOrDraft(i, { ...p.issue, ...withoutNulls(u.issue) })
      }
      return null
    case 'select_ticket': {
      const id = action?.kind === 'select_ticket' ? action.ticketId : !action ? u.ticketId : null
      if (!id || !p.ticketIds.includes(id)) return null
      return p.purpose === 'status' ? showTicket(i, id) : addInfo(i, id, p.text)
    }
    case 'await_info':
      if (action) return null
      return addInfo(i, p.ticketId, u.infoText ?? u.issue?.description ?? null)
    case 'confirm_comment':
      return yes
        ? out({ action: 'add_comment', ticketId: p.ticketId, text: p.text }, RULE.confirmFirst)
        : null
    case 'confirm_reopen':
      return yes ? out({ action: 'reopen', ticketId: p.ticketId, text: p.text }, RULE.reopen) : null
    case 'clarifying':
      return null
    case 'offer_transfer':
      if (yes) return transfer(i, p.reason, RULE.overdue, p.ticketId)
      if (action?.kind === 'add_info')
        return out({ action: 'ask', field: 'info' }, 'Complementar o chamado', {
          kind: 'await_info',
          ticketId: p.ticketId,
        })
      return null
  }
}

function ticketStatus(i: DecideInput): Decided {
  const id = i.understanding.ticketId
  if (id) return showTicket(i, id)
  const open = i.tickets.filter(isOpen)
  if (open.length === 0) return out({ action: 'no_tickets' }, 'Nenhum chamado aberto')
  if (open.length === 1 && open[0]) return showTicket(i, open[0].id)
  const ticketIds = open.map((t) => t.id)
  return out(
    { action: 'select_ticket', ticketIds },
    'Mais de um chamado aberto: perguntar qual',
    { kind: 'select_ticket', purpose: 'status', ticketIds, text: null },
    ticketOptions(open),
  )
}

function showTicket(i: DecideInput, id: string): Decided {
  const t = own(i, id)
  if (!t) return out({ action: 'ticket_not_found', ticketId: id }, RULE.privacy)
  const overdue = isOverdue(t, i.now)
  const decision: Decision = {
    action: 'show_ticket',
    ticketId: t.id,
    overdue,
    dueAt: dueAt(t.priority, new Date(t.updatedAt)).toISOString(),
  }
  if (!overdue) return out(decision, 'Consulta do próprio chamado')
  const offer = handoffDecision({ userAsked: false, confidence: 1, overdue })
  return out(
    decision,
    RULE.overdue,
    { kind: 'offer_transfer', ticketId: t.id, reason: offer?.reason ?? 'overdue' },
    QR.overdue,
  )
}

function addInfo(i: DecideInput, id: string | null, text: string | null): Decided {
  if (!id) {
    const open = i.tickets.filter(isOpen)
    if (open.length === 0)
      return out({ action: 'no_tickets' }, 'Nenhum chamado aberto para complementar')
    if (open.length > 1) {
      const ticketIds = open.map((t) => t.id)
      return out(
        { action: 'select_ticket', ticketIds },
        'Mais de um chamado aberto: perguntar qual',
        { kind: 'select_ticket', purpose: 'add_info', ticketIds, text },
        ticketOptions(open),
      )
    }
    id = open[0]?.id ?? null
  }
  const t = id ? own(i, id) : undefined
  if (!t) return out({ action: 'ticket_not_found', ticketId: id ?? '' }, RULE.privacy)
  if (!text)
    return out({ action: 'ask', field: 'info' }, 'Falta a informação a acrescentar', {
      kind: 'await_info',
      ticketId: t.id,
    })
  return complement(i, t, text, false)
}

/** Adding to an open ticket, or reopening a recently resolved one; both need confirmation. */
function complement(i: DecideInput, t: Ticket, text: string, duplicate: boolean): Decided {
  if (isOpen(t)) {
    return out(
      { action: 'propose_comment', ticketId: t.id, text, duplicate },
      duplicate ? RULE.duplicate : RULE.confirmFirst,
      { kind: 'confirm_comment', ticketId: t.id, text },
      QR.yesNo,
    )
  }
  if (canReopen(t, i.now)) {
    return out(
      { action: 'propose_reopen', ticketId: t.id, text },
      RULE.reopen,
      { kind: 'confirm_reopen', ticketId: t.id, text },
      QR.yesNo,
    )
  }
  return out(
    { action: 'ticket_closed', ticketId: t.id },
    'Resolvido há mais de 7 dias: abrir um chamado novo',
  )
}

function newIssue(i: DecideInput, issue: IssueFields): Decided {
  const u = i.understanding
  if (u.kbArticleId && i.articles.some((a) => a.id === u.kbArticleId)) {
    return out(
      { action: 'answer_kb', articleId: u.kbArticleId },
      RULE.kb,
      { kind: 'kb_suggested', issue, articleId: u.kbArticleId },
      QR.kbFollowUp,
    )
  }
  const related = u.ticketId ? own(i, u.ticketId) : undefined
  if (related && (isOpen(related) || canReopen(related, i.now))) {
    return complement(i, related, issue.description, true)
  }
  return collectOrDraft(i, issue)
}

/** Ask for what Anexo A requires, one question at a time, then show the draft. */
function collectOrDraft(i: DecideInput, issue: IssueFields): Decided {
  if (!issue.affected) {
    return out(
      { action: 'ask', field: 'affected' },
      RULE.required,
      { kind: 'collect', issue, asking: 'affected' },
      QR.affected,
    )
  }
  if (issue.type === 'INC' && issue.blocked === null && issue.deadlineToday === null) {
    return out(
      { action: 'ask', field: 'urgency' },
      RULE.required,
      { kind: 'collect', issue, asking: 'urgency' },
      QR.urgency,
    )
  }
  const { priority, reason } = classifyPriority({
    type: issue.type,
    affected: issue.affected as Affected,
    blocked: issue.blocked ?? false,
    deadlineToday: issue.deadlineToday ?? false,
  })
  const draft: TicketDraft = {
    type: issue.type,
    title: issue.title.slice(0, 120),
    description: issue.description,
    category: issue.category,
    priority,
    affected: issue.affected as Affected,
  }
  const due = dueAt(priority, i.now).toISOString()
  return out(
    { action: 'propose_draft', draft, priorityReason: reason, dueAt: due },
    `${RULE.confirmFirst} · Prioridade ${labels.priority[priority].toLowerCase()}: ${reason.toLowerCase()}`,
    { kind: 'confirm_create', issue, draft, priorityReason: reason, editing: false },
    QR.confirmDraft,
  )
}

function transfer(
  i: DecideInput,
  reason: HandoffReason,
  rule: string,
  ticketId: string | null,
): Decided {
  const t = ticketId ? own(i, ticketId) : undefined
  const team = reason === 'critical' || (t && isOverdue(t, i.now)) ? 'N2' : 'N1'
  return out(
    {
      action: 'transfer',
      reason,
      team,
      summary: i.understanding.caseSummary,
      ticketId: t?.id ?? null,
    },
    rule,
  )
}

const own = (i: DecideInput, id: string) => i.tickets.find((t) => t.id === id.toUpperCase())
const pendingTicketId = (p: Pending | null) => (p && 'ticketId' in p ? p.ticketId : null)
const ticketOptions = (ts: Ticket[]): QuickReply[] =>
  ts.map((t) => ({
    label: `${t.id} · ${t.title}`,
    action: { kind: 'select_ticket', ticketId: t.id },
  }))
const withoutNulls = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as Partial<T>
