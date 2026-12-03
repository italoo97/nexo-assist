'use client'

import type { TraceStep, TurnTrace } from '@nexo/agent'
import { labels } from '@nexo/domain'
import { AlertTriangle, Check, ChevronDown, Loader2 } from 'lucide-react'
import { useState } from 'react'

const INTENT: Record<string, string> = {
  question: 'Dúvida',
  ticket_status: 'Consulta de chamado',
  add_info: 'Complemento de chamado',
  new_issue: 'Problema ou pedido novo',
  confirm: 'Confirmação',
  cancel: 'Cancelamento',
  edit: 'Edição do rascunho',
  talk_to_human: 'Pedido de analista',
  out_of_scope: 'Assunto fora de TI',
  greeting: 'Saudação',
  unclear: 'Não ficou claro',
}

const ACTION: Record<string, string> = {
  answer_kb: 'Respondeu com a central de ajuda',
  kb_miss: 'Nenhum artigo se aplica',
  show_ticket: 'Mostrou o chamado',
  select_ticket: 'Pediu para escolher o chamado',
  no_tickets: 'Informou que não há chamados abertos',
  ticket_not_found: 'Chamado não está entre os seus',
  ticket_closed: 'Chamado encerrado há mais de 7 dias',
  ask: 'Pediu uma informação que faltava',
  propose_draft: 'Mostrou o rascunho para confirmação',
  create_ticket: 'Criou o chamado',
  propose_comment: 'Propôs atualizar um chamado existente',
  add_comment: 'Atualizou o chamado',
  propose_reopen: 'Propôs reabrir o chamado',
  reopen: 'Reabriu o chamado',
  transfer: 'Transferiu para um analista',
  offer_transfer: 'Ofereceu um analista',
  redirect: 'Redirecionou: fora do escopo de TI',
  smalltalk: 'Conversa, sem ação',
  clarify: 'Pediu para reformular',
  cancelled: 'Cancelou o fluxo',
  service_unavailable: 'Sistema de chamados indisponível',
  action_failed: 'A ação falhou e pode ser repetida',
}

function StepIcon({ status }: { status: TraceStep['status'] }) {
  if (status === 'running')
    return <Loader2 className="size-3 animate-spin" aria-label="em andamento" />
  if (status === 'error') return <AlertTriangle className="size-3 text-danger" aria-label="erro" />
  return <Check className="size-3" aria-label="concluído" />
}

/** The status line above each answer: what the agent did, in plain words (prototype, Telas 2-3). */
export function StepLine({ steps, children }: { steps: TraceStep[]; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-3">
      <span className="font-semibold text-ink">Nexo Assist</span>
      {steps.map((s) => (
        <span key={s.id} className="inline-flex items-center gap-1.5">
          <StepIcon status={s.status} />
          {s.label}
        </span>
      ))}
      {children}
    </div>
  )
}

/** Expandable "why": what was understood, which rule decided, how sure, and what it cost. */
export function TraceDetails({ trace }: { trace: TurnTrace }) {
  const [open, setOpen] = useState(false)
  const u = trace.understood
  const pct = Math.round(u.confidence * 100)
  const tone = pct >= 80 ? 'bg-success' : pct >= 60 ? 'bg-warning' : 'bg-danger'
  const entities = [
    u.ticketId && ['Chamado', u.ticketId],
    u.kbArticleId && ['Artigo', u.kbArticleId],
    u.issue && ['Tipo', labels.type[u.issue.type]],
    u.issue && ['Categoria', labels.category[u.issue.category]],
    u.issue?.affected && ['Afetados', labels.affected[u.issue.affected]],
    u.issue?.blocked != null && ['Impedido de trabalhar', u.issue.blocked ? 'sim' : 'não'],
    u.issue?.deadlineToday && ['Compromisso hoje', 'sim'],
  ].filter(Boolean) as [string, string][]

  return (
    <div className="contents">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 rounded text-[12.5px] font-medium text-primary-text hover:underline"
      >
        Por quê?
        <ChevronDown className={`size-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 grid w-full basis-full gap-4 rounded-xl border border-rule bg-desk p-4 text-[13px] sm:grid-cols-2">
          <section className="flex flex-col gap-1.5">
            <h4 className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
              O que entendeu
            </h4>
            <p className="font-medium">
              {INTENT[u.intent] ?? u.intent}
              {u.source === 'button' && (
                <span className="font-normal text-ink-3"> · opção clicada</span>
              )}
            </p>
            <div className="flex items-center gap-2" title="Confiança do entendimento">
              <div className="h-1.5 w-28 overflow-hidden rounded-full bg-rule">
                <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
              </div>
              <span className="font-data text-xs">{pct}% de confiança</span>
            </div>
            <p className="text-ink-2">{u.reason}</p>
            {entities.length > 0 && (
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                {entities.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-ink-3">{k}</dt>
                    <dd className="font-data">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section className="flex flex-col gap-1.5">
            <h4 className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
              O que decidiu e por quê
            </h4>
            <p className="font-medium">{ACTION[trace.decision.action] ?? trace.decision.action}</p>
            <p className="text-ink-2">{trace.decision.rule}</p>
          </section>

          <section className="flex flex-col gap-1.5 sm:col-span-2">
            <h4 className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Passos</h4>
            <ol className="flex flex-col gap-1">
              {trace.steps.map((s) => (
                <li key={s.id} className="grid grid-cols-[14px_1fr_auto] items-start gap-2">
                  <span className="pt-0.5 text-ink-3">
                    <StepIcon status={s.status} />
                  </span>
                  <span>
                    {s.label}
                    {s.detail && <span className="block text-xs text-ink-3">{s.detail}</span>}
                  </span>
                  {s.ms != null && <span className="font-data text-xs text-ink-3">{s.ms} ms</span>}
                </li>
              ))}
            </ol>
          </section>

          <footer className="flex flex-wrap gap-x-4 gap-y-1 border-t border-rule pt-3 font-data text-xs text-ink-3 sm:col-span-2">
            <span>{trace.model}</span>
            <span>
              {trace.usage.inputTokens} tokens entrada · {trace.usage.outputTokens} saída
            </span>
            <span>{(trace.latencyMs / 1000).toFixed(1)} s no total</span>
          </footer>
        </div>
      )}
    </div>
  )
}
