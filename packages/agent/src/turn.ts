import { createHash } from 'node:crypto'
import { RequestContext } from '@mastra/core/request-context'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { dueAt, labels, SLA, type SupportTeam, type Ticket, type TicketDraft } from '@nexo/domain'
import type { Article, TicketClient } from '@nexo/ticket-client'
import { z } from 'zod'
import type { NexoAgents } from './agents'
import { decide } from './decide'
import { formatDue } from './format'
import { respond } from './respond'
import type { Decided, Decision, Pending, QuickReply, Understanding, UserAction } from './types'
import { understand } from './understand'

// ---------- public types ----------

export interface TurnInput {
  employee: { id: string; name: string }
  /** Free text, or the label of the button the employee clicked. */
  message: string
  action: UserAction | null
  pending: Pending | null
  history: { role: 'user' | 'assistant'; text: string }[]
  /** Scopes idempotency keys: the same draft in the same conversation creates one ticket, however many retries. */
  conversationId: string
}

/** One line above the answer ("consultou seus chamados"), with the detail behind it. */
export interface TraceStep {
  id: string
  label: string
  status: 'running' | 'done' | 'error'
  detail?: string
  ms?: number
}

export type Card =
  | { kind: 'ticket'; ticket: Ticket; overdue: boolean; dueAt: string }
  | { kind: 'ticket_list'; tickets: Ticket[] }
  | { kind: 'draft'; draft: TicketDraft; priorityReason: string; dueAt: string }
  | { kind: 'article'; article: Article }

export interface Handoff {
  reason: string
  team: SupportTeam
  summary: string
  ticketId: string | null
  eta: string
}

export interface TurnTrace {
  understood: Understanding & { source: 'model' | 'button' }
  decision: { action: Decision['action']; rule: string }
  steps: TraceStep[]
  usage: { inputTokens: number; outputTokens: number }
  model: string
  latencyMs: number
}

export interface TurnResult {
  reply: string
  decision: Decision
  pending: Pending | null
  quickReplies: QuickReply[]
  cards: Card[]
  handoff: Handoff | null
  trace: TurnTrace
}

export type TurnEvent =
  | { type: 'step'; step: TraceStep }
  | { type: 'text'; delta: string }
  | { type: 'done'; result: TurnResult }

export interface TurnDeps {
  agents: NexoAgents
  /** Built per turn so retries against the flaky legacy system show up in this turn's trace. */
  makeClient: (hooks: { onRetry: (attempt: number) => void }) => TicketClient
  now?: () => Date
}

// ---------- pipeline ----------

interface State {
  input: TurnInput
  now: Date
  tickets: Ticket[]
  articles: Article[]
  serviceDown: boolean
  understood?: TurnTrace['understood']
  decided?: Decided
  facts: Record<string, unknown>
  cards: Card[]
  handoff: Handoff | null
  steps: TraceStep[]
  usage: TurnTrace['usage']
  /** Models that actually answered this turn (fallbacks included). */
  models: Set<string>
  reply?: string
}

interface Runtime {
  deps: TurnDeps
  client: TicketClient
  emit: (e: TurnEvent) => Promise<void>
  state: State
}

const S = z.custom<State>()
const rt = (rc: RequestContext) => rc.get('runtime') as Runtime

/** Runs `fn` as a visible trace step: emitted as running, then done/error with timing. */
async function traced<T>(
  r: Runtime,
  id: string,
  label: string,
  fn: () => Promise<T>,
  detail?: (v: T) => string,
): Promise<T> {
  const step: TraceStep = { id, label, status: 'running' }
  await r.emit({ type: 'step', step: { ...step } })
  const t0 = performance.now()
  try {
    const v = await fn()
    Object.assign(step, {
      status: 'done',
      ms: Math.round(performance.now() - t0),
      ...(detail ? { detail: detail(v) } : {}),
    })
    return v
  } catch (e) {
    Object.assign(step, {
      status: 'error',
      ms: Math.round(performance.now() - t0),
      detail: (e as Error).message,
    })
    throw e
  } finally {
    r.state.steps.push(step)
    await r.emit({ type: 'step', step: { ...step } })
  }
}

const loadContext = createStep({
  id: 'load-context',
  inputSchema: S,
  outputSchema: S,
  execute: async ({ requestContext }) => {
    const r = rt(requestContext)
    const { state: s, client } = r
    const kb = !s.input.action && s.input.message.trim().length >= 3
    const [tickets, articles] = await Promise.allSettled([
      traced(
        r,
        'tickets',
        'consultou seus chamados',
        () => client.listTickets(s.input.employee.id),
        (t) => `${t.length} chamado(s) do funcionário`,
      ),
      kb
        ? traced(
            r,
            'kb',
            'buscou na central de ajuda',
            () => client.searchKb(s.input.employee.id, s.input.message),
            (a) => a.map((x) => `${x.title} (${x.score.toFixed(2)})`).join(' · '),
          )
        : Promise.resolve([]),
    ])
    s.tickets = tickets.status === 'fulfilled' ? tickets.value : []
    s.articles = articles.status === 'fulfilled' ? articles.value.filter((a) => a.relevant) : []
    s.serviceDown = tickets.status === 'rejected'
    return s
  },
})

const BUTTON: Omit<Understanding, 'caseSummary'> = {
  intent: 'unclear',
  confidence: 1,
  reason: 'Opção selecionada no chat',
  ticketId: null,
  kbArticleId: null,
  infoText: null,
  issue: null,
}

const understandStep = createStep({
  id: 'understand',
  inputSchema: S,
  outputSchema: S,
  execute: async ({ requestContext }) => {
    const r = rt(requestContext)
    const s = r.state
    if (s.serviceDown) return s
    if (s.input.action) {
      s.understood = { ...BUTTON, caseSummary: lastSummary(s.input), source: 'button' }
      return s
    }
    const { understanding, usage, modelId } = await traced(
      r,
      'understand',
      'entendeu o pedido',
      () =>
        understand(
          r.deps.agents,
          {
            now: s.now,
            employeeName: s.input.employee.name,
            history: s.input.history.slice(-6),
            tickets: s.tickets,
            articles: s.articles,
            pending: s.input.pending,
            message: s.input.message,
          },
          modelFailed(r),
        ),
      ({ understanding: u }) => `${u.intent} · confiança ${Math.round(u.confidence * 100)}%`,
    )
    addUsage(s, usage)
    if (modelId) s.models.add(modelId)
    s.understood = { ...understanding, source: 'model' }
    return s
  },
})

const decideStep = createStep({
  id: 'decide',
  inputSchema: S,
  outputSchema: S,
  execute: async ({ requestContext }) => {
    const r = rt(requestContext)
    const s = r.state
    if (s.serviceDown || !s.understood) {
      s.decided = {
        decision: { action: 'service_unavailable' },
        rule: 'Sistema de chamados indisponível',
        pending: s.input.pending,
        quickReplies: [],
      }
      return s
    }
    const d = decide({
      now: s.now,
      pending: s.input.pending,
      action: s.input.action,
      understanding: s.understood,
      tickets: s.tickets,
      articles: s.articles,
    })
    s.decided = d
    for (const [id, label] of decisionSteps(d.decision)) {
      await traced(r, id, label, async () => d.rule)
    }
    return s
  },
})

const actStep = createStep({
  id: 'act',
  inputSchema: S,
  outputSchema: S,
  execute: async ({ requestContext }) => {
    const r = rt(requestContext)
    const s = r.state
    const d = s.decided as Decided
    const me = s.input.employee.id
    const byId = (id: string) => s.tickets.find((t) => t.id === id)
    try {
      switch (d.decision.action) {
        case 'answer_kb': {
          const article = s.articles.find(
            (a) => a.id === (d.decision as { articleId: string }).articleId,
          )
          if (article) s.cards.push({ kind: 'article', article })
          s.facts.article = article
          break
        }
        case 'show_ticket': {
          const { ticketId, overdue, dueAt } = d.decision
          const t = byId(ticketId)
          if (t) s.cards.push({ kind: 'ticket', ticket: t, overdue, dueAt })
          s.facts.ticket = t && ticketFacts(t, s.now)
          s.facts.overdue = overdue
          s.facts.sla = t && SLA[t.priority].label
          break
        }
        case 'select_ticket': {
          const ids = d.decision.ticketIds
          s.cards.push({
            kind: 'ticket_list',
            tickets: s.tickets.filter((t) => ids.includes(t.id)),
          })
          s.facts.openTickets = ids.length
          break
        }
        case 'propose_draft': {
          const { draft, priorityReason, dueAt } = d.decision
          s.cards.push({ kind: 'draft', draft, priorityReason, dueAt })
          s.facts.priority = labels.priority[draft.priority]
          s.facts.priorityReason = priorityReason
          s.facts.firstResponseBy = formatDue(dueAt, s.now)
          break
        }
        case 'propose_comment':
        case 'propose_reopen':
        case 'ticket_closed':
        case 'offer_transfer': {
          const t = byId(d.decision.ticketId)
          s.facts.ticket = t && ticketFacts(t, s.now)
          break
        }
        case 'create_ticket': {
          const { draft, handoff } = d.decision
          const t = await traced(
            r,
            'create',
            'criou o chamado',
            () => r.client.createTicket(me, draft, idempotencyKey(s.input.conversationId, draft)),
            (t) => t.id,
          )
          s.cards.push({ kind: 'ticket', ticket: t, overdue: false, dueAt: dueAtIso(t) })
          s.facts.created = ticketFacts(t, s.now)
          s.facts.firstResponseBy = formatDue(dueAtIso(t), s.now)
          if (handoff)
            await doTransfer(
              r,
              {
                reason: 'critical',
                team: 'N2',
                ticketId: t.id,
                summary: s.understood?.caseSummary || draft.description,
              },
              t,
            )
          break
        }
        case 'add_comment': {
          const { ticketId, text } = d.decision
          const t = await traced(r, 'comment', `atualizou o ${ticketId}`, () =>
            r.client.addComment(me, ticketId, text),
          )
          s.cards.push({ kind: 'ticket', ticket: t, overdue: false, dueAt: dueAtIso(t) })
          s.facts.updated = ticketFacts(t, s.now)
          break
        }
        case 'reopen': {
          const { ticketId, text } = d.decision
          const t = await traced(r, 'reopen', `reabriu o ${ticketId}`, () =>
            r.client.reopen(me, ticketId, text),
          )
          s.cards.push({ kind: 'ticket', ticket: t, overdue: false, dueAt: dueAtIso(t) })
          s.facts.reopened = ticketFacts(t, s.now)
          break
        }
        case 'transfer': {
          const { reason, team, ticketId, summary } = d.decision
          await doTransfer(
            r,
            { reason, team, ticketId, summary },
            ticketId ? byId(ticketId) : undefined,
          )
          break
        }
      }
    } catch (e) {
      // The legacy system stayed down through every retry. Keep the pending step so the same
      // button can be clicked again; nothing was written (creation is idempotent anyway).
      const retry: UserAction =
        d.decision.action === 'transfer' ? { kind: 'handoff' } : { kind: 'confirm' }
      s.decided = {
        ...d,
        decision: { action: 'action_failed', attempted: d.decision.action },
        pending: s.input.pending,
        quickReplies: [{ label: 'Tentar de novo', action: retry }],
      }
      s.facts.error = (e as Error).message
    }
    return s
  },
})

async function doTransfer(r: Runtime, h: Omit<Handoff, 'eta'>, t: Ticket | undefined) {
  const s = r.state
  const eta = SLA[t?.priority === 'critical' || h.reason === 'critical' ? 'critical' : 'high'].label
  if (h.ticketId) {
    const id = h.ticketId
    // The conversation handoff must not depend on the legacy system: if this note fails,
    // the analyst still gets the conversation and its summary.
    await traced(r, 'transfer-ticket', `encaminhou o ${id} ao Suporte ${h.team}`, () =>
      r.client.transfer(s.input.employee.id, id, h.team, h.summary),
    ).catch(() => undefined)
  }
  await traced(
    r,
    'handoff',
    'transferiu para um analista',
    async () => `Suporte ${h.team} · ${h.summary}`,
    (x) => x,
  )
  s.handoff = { ...h, eta }
  s.facts.transfer = { team: `Suporte ${h.team}`, contactWithin: eta, reason: h.reason }
}

const respondStep = createStep({
  id: 'respond',
  inputSchema: S,
  outputSchema: S,
  execute: async ({ requestContext }) => {
    const r = rt(requestContext)
    const s = r.state
    const d = s.decided as Decided
    // What was checked before deciding, so the reply can say it in half a sentence (prototype, Tela 2).
    const u = s.understood
    // Only for actions about a problem or a question: mentioning articles on an out-of-scope or
    // status reply reads as nonsense ("the password article does not apply to your vacation").
    const aboutAProblem = [
      'ask',
      'propose_draft',
      'answer_kb',
      'kb_miss',
      'propose_comment',
      'propose_reopen',
    ]
    if (u?.source === 'model' && aboutAProblem.includes(d.decision.action)) {
      s.facts.checked = {
        understood: u.reason,
        helpArticlesConsidered: s.articles.map((a) => a.title),
        articleApplies: u.kbArticleId !== null,
        relatedTicket: u.ticketId,
      }
    }
    const brief = `Funcionário: ${s.input.employee.name}
Mensagem: """${s.input.message}"""
Decisão: ${JSON.stringify(d.decision)}
Regra aplicada: ${d.rule}
Fatos: ${JSON.stringify(s.facts)}
Botões exibidos: ${d.quickReplies.map((q) => q.label).join(' | ') || 'nenhum'}`
    const { text, usage, modelId } = await respond(
      r.deps.agents,
      brief,
      (delta) => r.emit({ type: 'text', delta }),
      modelFailed(r),
    )
    addUsage(s, usage)
    if (modelId) s.models.add(modelId)
    s.reply = text
    return s
  },
})

export const turnWorkflow = createWorkflow({ id: 'nexo-turn', inputSchema: S, outputSchema: S })
  .then(loadContext)
  .then(understandStep)
  .then(decideStep)
  .then(actStep)
  .then(respondStep)
  .commit()

/** Runs one conversation turn, streaming trace steps and text as they happen. */
export async function* runTurn(input: TurnInput, deps: TurnDeps): AsyncGenerator<TurnEvent> {
  const t0 = Date.now()
  const queue: TurnEvent[] = []
  let wake: (() => void) | undefined
  const push = async (e: TurnEvent) => {
    queue.push(e)
    wake?.()
  }
  const state: State = {
    input,
    now: deps.now?.() ?? new Date(),
    tickets: [],
    articles: [],
    serviceDown: false,
    facts: {},
    cards: [],
    handoff: null,
    steps: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    models: new Set(),
  }
  const runtime: Runtime = { deps, state, emit: push, client: undefined as unknown as TicketClient }
  let retries = 0
  runtime.client = deps.makeClient({
    onRetry: (attempt) => {
      const step: TraceStep = {
        id: `retry-${++retries}`,
        label: 'sistema de chamados instável, tentando de novo',
        status: 'done',
        detail: `tentativa ${attempt + 1}`,
      }
      state.steps.push(step) // kept in the saved trace, not only streamed
      void push({ type: 'step', step })
    },
  })

  const rc = new RequestContext()
  rc.set('runtime', runtime)
  const run = await turnWorkflow.createRun()
  let finished = false
  let failure: unknown
  const done = run
    .start({ inputData: state, requestContext: rc })
    .then((res) => {
      if (res.status !== 'success')
        failure = 'error' in res ? res.error : new Error(`workflow ${res.status}`)
    })
    .catch((e) => {
      failure = e
    })
    .finally(() => {
      finished = true
      wake?.()
    })

  while (!finished || queue.length) {
    if (queue.length) {
      yield queue.shift() as TurnEvent
      continue
    }
    await new Promise<void>((r) => {
      wake = r
    })
    wake = undefined
  }
  await done
  if (failure) throw failure

  const d = state.decided as Decided
  yield {
    type: 'done',
    result: {
      reply: state.reply ?? '',
      decision: d.decision,
      pending: d.pending,
      quickReplies: d.quickReplies,
      cards: state.cards,
      handoff: state.handoff,
      trace: {
        understood: state.understood ?? {
          ...BUTTON,
          intent: 'unclear',
          confidence: 0,
          caseSummary: '',
          source: 'button',
        },
        decision: { action: d.decision.action, rule: d.rule },
        steps: state.steps,
        usage: state.usage,
        model: [...state.models].join(' · ') || deps.agents.chain[0] || '',
        latencyMs: Date.now() - t0,
      },
    },
  }
}

// ---------- helpers ----------

/** A model failed and the next one takes over: shown in the trace so a slow turn explains itself. */
const modelFailed = (r: Runtime) => (model: string, error: unknown) => {
  const status = (error as { statusCode?: number }).statusCode
  const why = status
    ? `HTTP ${status}`
    : (error as Error).name === 'TimeoutError'
      ? 'sem resposta a tempo'
      : (error as Error).message
  const step: TraceStep = {
    id: `fallback-${r.state.steps.length}`,
    label: `${model.split('/').pop()} indisponível, tentando o próximo modelo`,
    status: 'error',
    detail: why.slice(0, 160),
  }
  r.state.steps.push(step)
  void r.emit({ type: 'step', step })
}

function decisionSteps(d: Decision): [string, string][] {
  switch (d.action) {
    case 'propose_draft':
      return [
        ['priority', 'classificou a prioridade'],
        ['sla', 'consultou o SLA'],
        ['draft', 'montou o rascunho'],
      ]
    case 'show_ticket':
      return [['sla', 'calculou o prazo']]
    case 'propose_comment':
      return [
        [
          d.duplicate ? 'duplicate' : 'match',
          d.duplicate ? 'encontrou um chamado sobre o mesmo problema' : 'identificou o chamado',
        ],
      ]
    case 'propose_reopen':
      return [['reopen-check', 'verificou se pode reabrir']]
    case 'redirect':
      return [['scope', 'identificou assunto fora de TI']]
    default:
      return []
  }
}

function ticketFacts(t: Ticket, now: Date) {
  return {
    id: t.id,
    title: t.title,
    status: labels.status[t.status],
    priority: labels.priority[t.priority],
    category: labels.category[t.category],
    lastUpdateDaysAgo: Math.floor((now.getTime() - new Date(t.updatedAt).getTime()) / 86_400_000),
    sla: SLA[t.priority].label,
  }
}

const idempotencyKey = (conversationId: string, draft: TicketDraft) =>
  createHash('sha256')
    .update(`${conversationId}:${JSON.stringify(draft)}`)
    .digest('hex')

const dueAtIso = (t: Ticket) => dueAt(t.priority, new Date(t.updatedAt)).toISOString()

function addUsage(
  s: State,
  u: { inputTokens?: number | undefined; outputTokens?: number | undefined } | undefined,
) {
  s.usage.inputTokens += u?.inputTokens ?? 0
  s.usage.outputTokens += u?.outputTokens ?? 0
}

const lastSummary = (i: TurnInput) =>
  i.history
    .filter((m) => m.role === 'user')
    .slice(-3)
    .map((m) => m.text)
    .join(' / ') || i.message
