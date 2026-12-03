'use client'

import { StepLine, TraceDetails } from '../trace'
import { ArticleCard, DraftCard, TicketCard, TicketList } from './cards'
import type { ChatMessage, OnAction, QuickReply, TraceStep } from './types'

interface AgentBodyProps {
  text: string
  steps: TraceStep[]
  cards: ChatMessage['cards']
  quickReplies: QuickReply[]
  trace: ChatMessage['trace']
  /** Buttons are live only on the latest answer while the agent owns the conversation. */
  interactive: boolean
  streaming?: boolean
  onAction?: OnAction | undefined
}

// The model is told to write plain text; strip stray markdown marks if it slips.
const plain = (t: string) => t.replace(/\*\*|__|`/g, '')

/** One agent answer: what it did (status line + "why"), the text, then cards and options. */
export function AgentBody({
  text,
  steps,
  cards,
  quickReplies,
  trace,
  interactive,
  streaming,
  onAction,
}: AgentBodyProps) {
  const draft = cards?.find((c) => c.kind === 'draft')
  const list = cards?.find((c) => c.kind === 'ticket_list')
  // Draft actions live inside the draft card; ticket choices are the list rows themselves.
  const chips = quickReplies.filter((q) => !(draft || (list && q.action.kind === 'select_ticket')))
  return (
    <div className="flex w-full max-w-[600px] flex-col gap-1.5">
      <StepLine steps={steps}>{trace && <TraceDetails trace={trace} />}</StepLine>
      {(text || streaming) && (
        <div className="flex flex-col gap-3 rounded-[4px_12px_12px_12px] border border-rule bg-paper px-4 py-3">
          <p
            className={`text-[14.5px] leading-relaxed whitespace-pre-wrap ${streaming ? 'caret' : ''}`}
          >
            {plain(text)}
          </p>
          {interactive && chips.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {chips.map((q, i) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => onAction?.(q.label, q.action)}
                  className="inline-flex items-center gap-2 rounded-lg border border-rule bg-paper px-3 py-1.5 text-[13.5px] font-medium hover:border-primary hover:bg-primary-soft hover:text-primary-text"
                >
                  <kbd className="grid size-4 place-items-center rounded-md bg-desk font-ui text-[11px] text-ink-3">
                    {i + 1}
                  </kbd>
                  {q.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {cards?.map((c, i) => {
        const key = `${c.kind}-${i}`
        if (c.kind === 'draft')
          return (
            <DraftCard
              key={key}
              card={c}
              actions={interactive ? quickReplies : []}
              onAction={onAction}
              disabled={!interactive}
            />
          )
        if (c.kind === 'ticket') return <TicketCard key={key} card={c} />
        if (c.kind === 'ticket_list')
          return <TicketList key={key} card={c} selectable={interactive} onAction={onAction} />
        return <ArticleCard key={key} card={c} />
      })}
    </div>
  )
}

export function SystemLine({ text }: { text: string }) {
  return (
    <div className="flex justify-center">
      <span className="rounded-full bg-desk px-3 py-1 text-xs text-ink-3">{text}</span>
    </div>
  )
}
