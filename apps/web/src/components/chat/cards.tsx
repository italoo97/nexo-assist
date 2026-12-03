'use client'

import { labels, SLA } from '@nexo/domain'
import { BookOpen } from 'lucide-react'
import { ago, fmtDate, fmtDateTime, fmtDue, PriorityLabel, StatusBadge } from '../ticket-ui'
import type { Card, OnAction, QuickReply } from './types'

type CardOf<K extends Card['kind']> = Extract<Card, { kind: K }>

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[12.5px] text-ink-3">{label}</span>
      <span className="text-[14.5px] font-medium">{children}</span>
    </div>
  )
}

const shell = 'w-full overflow-hidden rounded-2xl border border-ink/10 bg-paper'

export function DraftCard({
  card,
  actions,
  onAction,
  disabled,
}: {
  card: CardOf<'draft'>
  actions: QuickReply[]
  onAction?: OnAction | undefined
  disabled: boolean
}) {
  const { draft } = card
  return (
    <article className={shell} aria-label="Rascunho de chamado">
      <div className="flex flex-col gap-1.5 px-[18px] pt-4 pb-3.5">
        <div className="flex items-center gap-2 pb-0.5 text-[12.5px] text-ink-3">
          <span className="font-medium">Novo chamado</span>
          <span className="size-[3px] rounded-full bg-rule" />
          <span>{labels.type[draft.type]}</span>
          <span className="flex-1" />
          <span className="inline-flex items-center gap-1.5 font-medium text-warning-text">
            <span className="size-1.5 rounded-full bg-warning" />
            {actions.length ? 'Aguardando confirmação' : 'Rascunho'}
          </span>
        </div>
        <h3 className="text-lg font-semibold tracking-tight">{draft.title}</h3>
        <p className="text-[13.5px] text-ink-2">{draft.description}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 border-t border-rule px-[18px] pt-3 pb-4 sm:grid-cols-3 sm:gap-6">
        <Field label="Categoria">{labels.category[draft.category]}</Field>
        <Field label="Prioridade">
          <PriorityLabel priority={draft.priority} />
          <span className="text-[13.5px] font-normal text-ink-3">
            {' '}
            · resposta {fmtDue(card.dueAt)}
          </span>
        </Field>
        <Field label="Afetados">{labels.affected[draft.affected]}</Field>
      </div>
      {actions.length > 0 && (
        <div className="flex items-center gap-1.5 border-t border-rule bg-desk py-2 pr-3.5 pl-2">
          {actions.map((a, i) => (
            <button
              key={a.label}
              type="button"
              disabled={disabled}
              onClick={() => onAction?.(a.label, a.action)}
              className={
                i === 0
                  ? 'inline-flex h-9 items-center gap-2 rounded-lg bg-cta pr-2.5 pl-3.5 text-[13.5px] font-semibold text-white hover:bg-cta-hover disabled:opacity-50'
                  : i === 1
                    ? 'h-9 rounded-lg border border-ink/12 bg-paper px-3.5 text-[13.5px] font-medium disabled:opacity-50'
                    : 'h-9 rounded-lg px-3.5 text-[13.5px] font-medium text-ink-2 disabled:opacity-50'
              }
            >
              {a.label}
              {i === 0 && (
                <kbd className="rounded-md bg-white/15 px-1.5 py-px font-ui text-[11.5px] text-white/80">
                  ⌘↵
                </kbd>
              )}
            </button>
          ))}
        </div>
      )}
    </article>
  )
}

export function TicketCard({ card }: { card: CardOf<'ticket'> }) {
  const t = card.ticket
  return (
    <article className={shell} aria-label={`Chamado ${t.id}`}>
      <div className="flex flex-col gap-1.5 px-[18px] pt-4 pb-3.5">
        <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
          <span>Chamado</span>
          <span className="font-data font-medium text-ink">{t.id}</span>
          <span className="flex-1" />
          <StatusBadge status={t.status} />
        </div>
        <h3 className="text-lg font-semibold tracking-tight">{t.title}</h3>
        <p className="text-[13.5px] text-ink-2">{t.description}</p>
      </div>
      <div className="grid grid-cols-2 gap-4 border-t border-rule px-[18px] pt-3 pb-4 sm:grid-cols-4">
        <Field label="Categoria">{labels.category[t.category]}</Field>
        <Field label="Prioridade">
          <PriorityLabel priority={t.priority} />
        </Field>
        <Field label="Aberto em">{fmtDateTime(t.createdAt)}</Field>
        <Field label="Última atualização">
          {ago(t.updatedAt)}
          {card.overdue ? (
            <span className="block text-[13px] font-medium text-danger-text">prazo vencido</span>
          ) : (
            t.status !== 'resolved' &&
            t.status !== 'closed' && (
              <span className="block text-[13px] font-normal text-ink-3">
                próxima resposta {fmtDue(card.dueAt)}
              </span>
            )
          )}
        </Field>
      </div>
      {card.overdue && (
        <p className="border-t border-rule bg-danger-soft px-[18px] py-2 text-[12.5px] text-danger-text">
          Sem atualização acima do prazo de {SLA[t.priority].label} para prioridade{' '}
          {labels.priority[t.priority].toLowerCase()}.
        </p>
      )}
    </article>
  )
}

export function TicketList({
  card,
  selectable,
  onAction,
}: {
  card: CardOf<'ticket_list'>
  selectable: boolean
  onAction?: OnAction | undefined
}) {
  return (
    <ul
      className="flex w-full flex-col overflow-hidden rounded-2xl border border-ink/10 bg-paper"
      aria-label="Seus chamados abertos"
    >
      {card.tickets.map((t, i) => (
        <li key={t.id} className={i ? 'border-t border-rule' : ''}>
          <button
            type="button"
            disabled={!selectable}
            onClick={() =>
              onAction?.(`${t.id} · ${t.title}`, { kind: 'select_ticket', ticketId: t.id })
            }
            className="grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-3 text-left enabled:hover:bg-desk disabled:cursor-default"
          >
            <span className="font-data text-[12.5px] text-ink-3">{i + 1}</span>
            <span className="min-w-0">
              <span className="block font-data text-[12.5px] text-ink-3">{t.id}</span>
              <span className="block truncate text-[14.5px] font-medium">{t.title}</span>
            </span>
            <span className="flex flex-col items-end gap-1">
              <StatusBadge status={t.status} />
              <span className="text-xs text-ink-3">{fmtDate(t.createdAt)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function ArticleCard({ card }: { card: CardOf<'article'> }) {
  return (
    <article className="flex w-full flex-col gap-1 rounded-2xl border border-ink/10 bg-paper px-[18px] py-3.5">
      <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-3">
        <BookOpen className="size-3.5" /> Central de ajuda
      </span>
      <h3 className="text-[15px] font-semibold">{card.article.title}</h3>
      <p className="text-[13.5px] text-ink-2">{card.article.body}</p>
    </article>
  )
}
