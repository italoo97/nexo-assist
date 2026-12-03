'use client'

import { isOpen, labels, type Ticket } from '@nexo/domain'
import { Bot, Headset, Loader2, LogOut, MessageSquare, Search, Send } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import {
  type ConsoleDetail,
  type ConsoleList,
  changeMode,
  conversationDetail,
  listConversations,
  sendAnalystMessage,
} from '@/app/console/actions'
import { logout } from '@/app/login/actions'
import type { ConsoleTab } from '@/server/console-queue'
import { SystemLine } from '../chat/message'
import type { ChatMessage } from '../chat/types'
import { useLive, useTyping, useTypingSignal } from '../live'
import { initials, NexoMark } from '../logo'
import { fmtDate, fmtTime, StatusBadge } from '../ticket-ui'
import { StepLine, TraceDetails } from '../trace'

type Filter = ConsoleTab
type Item = ConsoleList['items'][number]

const FILTERS: [Filter, string][] = [
  ['all', 'Todas'],
  ['waiting', 'Aguardando'],
  ['mine', 'Minhas'],
  ['agent', 'Agent'],
  ['closed', 'Encerradas'],
]

/** "há 12 min", "há 1 h 05 min": how long someone has been waiting for a person. */
function waited(since: string | null, now: number): string {
  if (!since) return ''
  const min = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000))
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  return `há ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`
}

const REASON: Record<string, string> = {
  user_request: 'pediu um analista',
  critical: 'prioridade crítica',
  overdue: 'chamado vencido',
  low_confidence: 'agent sem segurança',
}

function statusLine(c: Item, meId: string, now: number): [string, string] {
  if (c.mode === 'waiting_analyst') {
    const wait = `Aguardando ${waited(c.waitingSince, now)}`
    if (c.handoff?.reason === 'low_confidence')
      return [
        `${wait} · agent pediu ajuda (${Math.round((c.handoff.confidence ?? 0) * 100)}%)`,
        'text-violet-text',
      ]
    return [
      `${wait} · ${c.handoff?.ticketId ?? REASON[c.handoff?.reason ?? ''] ?? ''}`,
      'text-warning-text',
    ]
  }
  if (c.mode === 'analyst')
    return [
      c.analystId === meId ? 'Você está atendendo' : `${c.analystName} atendendo`,
      'text-primary-text',
    ]
  if (c.mode === 'closed') return ['Encerrada', 'text-ink-3']
  return ['Agent atendendo', 'text-success-text']
}

const when = (iso: string) => {
  const d = new Date(iso)
  return Date.now() - d.getTime() < 86_400_000 ? fmtTime(iso) : fmtDate(iso)
}

export function ConsoleView({
  me,
}: {
  me: { id: string; name: string; team: 'N1' | 'N2' | null }
}) {
  const [filter, setFilter] = useState<Filter>('all')
  // Wait times tick without a refetch.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const [q, setQ] = useState('')
  const [list, setList] = useState<ConsoleList | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<ConsoleDetail | null>(null)

  const loadList = useCallback(async () => setList(await listConversations(filter, q)), [filter, q])
  const loadDetail = useCallback(async () => {
    if (selected) setDetail(await conversationDetail(selected))
  }, [selected])
  useEffect(() => {
    void loadList()
  }, [loadList])
  useEffect(() => {
    void loadDetail()
  }, [loadDetail])

  // Real time (SSE): one agent turn emits a few events, so reloads are debounced.
  const { typing, mark, clear } = useTyping()
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const pending = useRef<{ timer?: ReturnType<typeof setTimeout>; detail: boolean }>({
    detail: false,
  })
  const reloadSoon = (detail: boolean) => {
    pending.current.detail ||= detail
    clearTimeout(pending.current.timer)
    pending.current.timer = setTimeout(() => {
      void loadList()
      if (pending.current.detail) void loadDetail()
      pending.current.detail = false
    }, 250)
  }
  useLive(
    '/api/console/events',
    (e) => {
      if (e.type === 'typing') return mark(e.conversationId, e.name)
      clear(e.conversationId)
      reloadSoon(e.conversationId === selectedRef.current)
    },
    () => reloadSoon(true),
  )

  // Open the first conversation waiting for someone.
  useEffect(() => {
    if (!selected && list?.items.length)
      setSelected(
        (list.items.find((i) => i.mode === 'waiting_analyst') ?? list.items[0])?.id ?? null,
      )
  }, [list, selected])

  const refreshAll = async () => {
    await Promise.all([loadList(), loadDetail()])
  }

  return (
    <div className="flex h-dvh bg-paper">
      <nav
        className="flex w-16 shrink-0 flex-col items-center gap-3 bg-desk py-4"
        aria-label="Console"
      >
        <NexoMark size={22} className="text-ink" />
        <span
          className="relative mt-4 grid size-10 place-items-center rounded-lg bg-paper text-ink shadow-sm"
          title="Conversas"
        >
          <MessageSquare className="size-5" />
          {!!list?.counts.waiting && (
            <span className="absolute -top-1 -right-1 grid min-w-4 place-items-center rounded-full bg-cta px-1 text-[10px] font-bold text-white">
              {list.counts.waiting}
            </span>
          )}
        </span>
        <span className="flex-1" />
        <span
          className="grid size-9 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-text"
          title={me.name}
        >
          {initials(me.name)}
        </span>
        <form action={logout}>
          <button
            type="submit"
            title="Sair"
            className="grid size-9 place-items-center rounded-lg text-ink-3 hover:bg-paper"
          >
            <LogOut className="size-4" />
          </button>
        </form>
      </nav>

      <section className="flex w-[380px] shrink-0 flex-col border-r border-rule">
        <header className="flex flex-col gap-3 px-5 pt-5 pb-3">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-semibold">Conversas</h1>
            <span className="inline-flex items-center gap-1.5 text-xs text-success-text">
              <span className="size-1.5 rounded-full bg-success" /> Disponível · Suporte {me.team}
            </span>
          </div>
          <label className="flex items-center gap-2 rounded-lg bg-desk px-3 py-2 text-[13.5px]">
            <Search className="size-4 text-ink-3" />
            <span className="sr-only">Pesquisar</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Pesquisar conversa ou chamado"
              className="flex-1 bg-transparent outline-none placeholder:text-ink-3"
            />
          </label>
          <div className="-mx-1 flex overflow-x-auto px-1 pb-1" role="tablist">
            {FILTERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilter(key)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-1 text-[12.5px] font-medium whitespace-nowrap ${filter === key ? 'bg-ink text-white' : 'text-ink-2 hover:bg-desk'}`}
              >
                {label}
                <span
                  className={`text-xs ${filter === key ? 'text-white/70' : key === 'waiting' && list?.counts.waiting ? 'font-semibold text-warning-text' : 'text-ink-3'}`}
                >
                  {list?.counts[key] ?? 0}
                </span>
              </button>
            ))}
          </div>
        </header>
        <ul className="flex-1 overflow-y-auto">
          {!list && (
            <li className="flex justify-center p-8 text-ink-3">
              <Loader2 className="size-4 animate-spin" />
            </li>
          )}
          {list?.items.length === 0 && (
            <li className="p-8 text-center text-[13.5px] text-ink-3">Nenhuma conversa aqui.</li>
          )}
          {list?.items.map((c) => {
            const [line, tone] = statusLine(c, me.id, now)
            // Needs a person: styled like an unread chat (bold, accent bar, unread count).
            const hot = c.attention && selected !== c.id
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelected(c.id)}
                  aria-label={
                    c.attention ? `${c.employeeName}, precisa de atendimento` : c.employeeName
                  }
                  className={`flex w-full gap-3 px-5 py-3 text-left ${selected === c.id ? 'bg-desk' : hot ? 'bg-primary-soft shadow-[inset_3px_0_0_var(--color-cta)] hover:bg-desk/60' : 'hover:bg-desk/60'}`}
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft text-[13px] font-semibold text-primary-text">
                    {initials(c.employeeName)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex justify-between gap-2">
                      <span
                        className={`truncate text-[14px] ${c.attention ? 'font-bold' : 'font-semibold'}`}
                      >
                        {c.employeeName}
                      </span>
                      <span
                        className={`shrink-0 text-xs ${c.attention ? 'font-semibold text-cta' : 'text-ink-3'}`}
                      >
                        {when(String(c.updatedAt))}
                      </span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span
                        className={`block truncate text-[13px] ${c.attention ? 'font-medium text-ink' : 'text-ink-2'}`}
                      >
                        {typing[c.id] ? (
                          <span className="text-success-text">digitando…</span>
                        ) : (
                          <>
                            {c.last?.role === 'agent' && 'Nexo: '}
                            {c.last?.text ?? '—'}
                          </>
                        )}
                      </span>
                      {c.attention && c.unread > 0 && (
                        <span
                          className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-cta px-1.5 text-[11px] font-bold text-white"
                          title={`${c.unread} mensagem(ns) sem resposta`}
                        >
                          {c.unread}
                        </span>
                      )}
                    </span>
                    <span className={`block truncate text-xs font-medium ${tone}`}>{line}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </section>

      {detail ? (
        <Conversation
          key={detail.conversation.id}
          detail={detail}
          me={me}
          onChange={refreshAll}
          typingName={typing[detail.conversation.id]}
        />
      ) : (
        <div className="grid flex-1 place-items-center bg-canvas text-[13.5px] text-ink-3">
          Selecione uma conversa
        </div>
      )}
    </div>
  )
}

function Conversation({
  detail,
  me,
  onChange,
  typingName,
}: {
  detail: ConsoleDetail
  me: { id: string; name: string }
  onChange: () => Promise<void>
  typingName?: string | undefined
}) {
  const { conversation: c, messages, tickets } = detail
  const [text, setText] = useState('')
  const signalTyping = useTypingSignal(c.id)
  const [pending, start] = useTransition()
  const endRef = useRef<HTMLDivElement>(null)
  const mine = c.mode === 'analyst' && c.analystId === me.id
  const first = c.employeeName.split(' ')[0]

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when a message arrives
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  const act = (op: 'takeover' | 'release' | 'close') =>
    start(async () => {
      await changeMode(c.id, op)
      await onChange()
    })
  const send = () =>
    start(async () => {
      if (await sendAnalystMessage(c.id, text)) setText('')
      await onChange()
    })

  const modeBadge = {
    agent: ['Agent atendendo', 'bg-success-soft text-success-text'],
    waiting_analyst: ['Aguardando atendente', 'bg-warning-soft text-warning-text'],
    analyst: [
      mine ? 'Você está atendendo' : `${c.analystName} atendendo`,
      'bg-primary-soft text-primary-text',
    ],
    closed: ['Encerrada', 'bg-desk text-ink-3'],
  }[c.mode]

  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col bg-canvas">
        <header className="flex items-center gap-3 border-b border-rule bg-paper px-5 py-3">
          <span className="grid size-10 place-items-center rounded-full bg-[#DCE9F7] text-[13px] font-semibold text-primary-text">
            {initials(c.employeeName)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{c.employeeName}</p>
            <p className="truncate text-xs text-ink-3">
              {c.department} · {c.employeeEmail}
              {c.handoff?.ticketId && ` · ${c.handoff.ticketId}`}
            </p>
          </div>
          {mine ? (
            <>
              <button
                type="button"
                disabled={pending}
                onClick={() => act('release')}
                className="h-9 rounded-lg border border-ink/12 bg-paper px-3.5 text-[13.5px] font-medium"
              >
                Devolver ao agent
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => act('close')}
                className="h-9 rounded-lg bg-danger-soft px-3.5 text-[13.5px] font-medium text-danger-text"
              >
                Encerrar atendimento
              </button>
            </>
          ) : (
            <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${modeBadge?.[1]}`}>
              {modeBadge?.[0]}
            </span>
          )}
        </header>

        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[760px] flex-col gap-4 px-6 py-6">
            {c.handoff && (
              <div className="rounded-xl border border-warning/30 bg-paper px-4 py-3 text-[13.5px]">
                <p className="text-xs font-semibold tracking-wide text-warning-text uppercase">
                  Resumo do agent · {REASON[c.handoff.reason] ?? c.handoff.reason}
                  {c.handoff.reason === 'low_confidence' &&
                    ` (${Math.round(c.handoff.confidence * 100)}%)`}
                </p>
                <p className="mt-1">{c.handoff.summary}</p>
                <p className="mt-1 text-xs text-ink-3">
                  Suporte {c.handoff.team} · prazo de contato {c.handoff.eta}
                </p>
              </div>
            )}
            {messages.map((m) => (
              <ConsoleMessage key={m.id} m={m} />
            ))}
            <div ref={endRef} />
          </div>
        </div>

        <footer className="border-t border-rule bg-paper px-5 py-3">
          {typingName && (
            <p className="mb-2 text-[12.5px] text-success-text" aria-live="polite">
              {typingName} está digitando…
            </p>
          )}
          {mine ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (text.trim()) send()
              }}
              className="flex items-center gap-2 rounded-xl border border-ink/12 py-1.5 pr-1.5 pl-4 focus-within:border-primary"
            >
              <label htmlFor="analyst-composer" className="sr-only">
                Resposta
              </label>
              <input
                id="analyst-composer"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  signalTyping()
                }}
                placeholder={`Responder para ${first}…`}
                className="flex-1 bg-transparent text-[14.5px] outline-none"
              />
              <button
                type="submit"
                disabled={pending || !text.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-cta px-3 text-[13.5px] font-semibold text-white disabled:opacity-40"
              >
                <Send className="size-3.5" /> Enviar
              </button>
            </form>
          ) : c.mode === 'closed' ? (
            <p className="text-center text-[13.5px] text-ink-3">Conversa encerrada.</p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <div className="flex-1">
                  <p className="text-[14px] font-semibold">
                    {c.mode === 'waiting_analyst'
                      ? `${first} espera um atendente`
                      : c.mode === 'analyst'
                        ? `${c.analystName} está atendendo`
                        : 'O agent está atendendo'}
                  </p>
                  <p className="text-xs text-ink-3">
                    {c.mode === 'agent' ? 'Você pode assumir a qualquer momento' : 'Agent pausado'}
                  </p>
                </div>
                {c.mode === 'waiting_analyst' && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => act('release')}
                    className="h-9 rounded-lg border border-ink/12 bg-paper px-3.5 text-[13.5px] font-medium"
                  >
                    Devolver ao agent
                  </button>
                )}
                {c.mode !== 'analyst' && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => act('takeover')}
                    className="h-9 rounded-lg bg-cta px-3.5 text-[13.5px] font-semibold text-white"
                  >
                    Assumir atendimento
                  </button>
                )}
              </div>
              <p className="rounded-lg bg-desk px-4 py-2.5 text-[13.5px] text-ink-3">
                Assuma o atendimento para responder
              </p>
            </div>
          )}
        </footer>
      </section>

      <TicketPanel
        name={first ?? c.employeeName}
        tickets={tickets}
        currentId={c.handoff?.ticketId ?? null}
      />
    </>
  )
}

function ConsoleMessage({ m }: { m: ChatMessage }) {
  if (m.role === 'system') return <SystemLine text={m.text} />
  if (m.role === 'employee')
    return (
      <div className="flex max-w-[560px] flex-col gap-1">
        <p className="w-fit rounded-[4px_12px_12px_12px] bg-paper px-4 py-2.5 text-[14.5px] whitespace-pre-wrap shadow-sm">
          {m.text}
        </p>
        <span className="text-[11px] text-ink-3">{fmtTime(m.createdAt)}</span>
      </div>
    )
  const agent = m.role === 'agent'
  return (
    <div className="flex flex-col items-end gap-1">
      <p className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-3">
        {agent ? <Bot className="size-3.5" /> : <Headset className="size-3.5" />}
        <b className="font-semibold text-ink">{m.authorName}</b>
        {agent && (
          <span className="rounded bg-violet-soft px-1.5 text-[10.5px] font-semibold text-violet-text">
            IA
          </span>
        )}
      </p>
      <p
        className={`max-w-[560px] rounded-[12px_4px_12px_12px] px-4 py-2.5 text-[14.5px] whitespace-pre-wrap ${agent ? 'bg-[#E3EEFB]' : 'bg-violet-soft'}`}
      >
        {m.text}
      </p>
      {m.trace && (
        <div className="flex max-w-[560px] justify-end">
          <StepLine steps={m.trace.steps}>
            <TraceDetails trace={m.trace} />
          </StepLine>
        </div>
      )}
      <span className="text-[11px] text-ink-3">{fmtTime(m.createdAt)}</span>
    </div>
  )
}

function TicketPanel({
  name,
  tickets,
  currentId,
}: {
  name: string
  tickets: Ticket[] | null
  currentId: string | null
}) {
  const current = tickets?.find((t) => t.id === currentId)
  const others = tickets?.filter((t) => t.id !== currentId) ?? []
  const open = tickets?.filter(isOpen).length ?? 0
  return (
    <aside
      className="hidden w-[340px] shrink-0 flex-col border-l border-rule bg-paper xl:flex"
      aria-label={`Chamados de ${name}`}
    >
      <header className="border-b border-rule px-5 py-4">
        <h2 className="font-semibold">Chamados de {name}</h2>
        {tickets && (
          <p className="text-xs text-ink-3">
            {open} abertos · {tickets.length - open} encerrados
          </p>
        )}
      </header>
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {!tickets ? (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-warning-text">
            Sistema de chamados indisponível agora. Tente em instantes.
          </p>
        ) : (
          <>
            {current && (
              <section className="mb-5">
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-ink-3 uppercase">
                  Desta conversa
                </h3>
                <div className="rounded-xl border border-rule p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-data text-[13px] font-medium">{current.id}</span>
                    <StatusBadge status={current.status} />
                  </div>
                  <p className="mt-1 text-[14px] font-semibold">{current.title}</p>
                  <p className="text-xs text-ink-3">
                    {labels.category[current.category]} · prioridade{' '}
                    {labels.priority[current.priority].toLowerCase()}
                  </p>
                  <p className="mt-2 text-[13px] text-ink-2">{current.description}</p>
                </div>
              </section>
            )}
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-ink-3 uppercase">
              {current ? 'Outros chamados' : 'Chamados'}
            </h3>
            <ul className="flex flex-col divide-y divide-rule">
              {others.map((t) => (
                <li key={t.id} className="py-2.5">
                  <p className="text-[13.5px] font-medium">{t.title}</p>
                  <p className="text-xs text-ink-3">
                    {t.id} · {labels.status[t.status]}
                    {t.resolvedAt && ` em ${fmtDate(t.resolvedAt)}`}
                  </p>
                </li>
              ))}
              {others.length === 0 && <li className="py-2 text-[13px] text-ink-3">Nenhum.</li>}
            </ul>
          </>
        )}
      </div>
    </aside>
  )
}
