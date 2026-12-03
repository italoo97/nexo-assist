'use client'

import { ArrowUp, Headset, Loader2, RotateCcw } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { startNewConversation } from '@/app/(employee)/actions'
import { useLive, useTyping, useTypingSignal } from '../live'
import { AgentBody, SystemLine } from './message'
import type {
  ChatMessage,
  ConversationMode,
  OnAction,
  TraceStep,
  TurnTrace,
  UserAction,
} from './types'

interface Props {
  initial: {
    messages: ChatMessage[]
    mode: ConversationMode
    analystName: string | null
    employeeMessages: number
    limit: number
  }
  firstName: string
}

interface Live {
  steps: TraceStep[]
  text: string
}

type StreamEvent =
  | { type: 'step'; step: TraceStep }
  | { type: 'text'; delta: string }
  | {
      type: 'done'
      result: {
        reply: string
        cards: ChatMessage['cards']
        quickReplies: ChatMessage['quickReplies']
        trace: TurnTrace
      }
    }
  | { type: 'queued' }
  | { type: 'error'; message: string }

/** Reads `data: {...}` lines from an SSE response body. */
async function* readSse(res: Response): AsyncGenerator<StreamEvent> {
  const reader = res.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buf += decoder.decode(value, { stream: true })
    let i = buf.indexOf('\n\n')
    while (i !== -1) {
      const line = buf.slice(0, i).replace(/^data: /, '')
      buf = buf.slice(i + 2)
      if (line) yield JSON.parse(line) as StreamEvent
      i = buf.indexOf('\n\n')
    }
  }
}

export function ChatView({ initial, firstName }: Props) {
  const [messages, setMessages] = useState(initial.messages)
  const [mode, setMode] = useState(initial.mode)
  const [analystName, setAnalystName] = useState(initial.analystName)
  const [count, setCount] = useState(initial.employeeMessages)
  const [live, setLive] = useState<Live | null>(null)
  const [error, setError] = useState<{
    message: string
    retry: { text: string; action: UserAction | null }
  } | null>(null)
  const [draft, setDraft] = useState('')
  const busy = live !== null
  const atLimit = count >= initial.limit
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const router = useRouter()
  // The top bar's status badge is server-rendered: refresh it when the conversation changes hands.
  useEffect(() => {
    if (mode !== initial.mode) router.refresh()
  }, [mode, initial.mode, router])

  const refresh = useCallback(async () => {
    const res = await fetch('/api/conversation', { cache: 'no-store' })
    if (!res.ok) return
    const data = (await res.json()) as {
      conversation: {
        mode: ConversationMode
        analystName: string | null
        employeeMessages: number
      } | null
      messages: ChatMessage[]
    }
    setMessages(data.messages)
    setMode(data.conversation?.mode ?? 'agent')
    setAnalystName(data.conversation?.analystName ?? null)
    setCount(data.conversation?.employeeMessages ?? 0)
  }, [])

  // Analyst replies and hand-off changes arrive in real time (SSE). During our own agent turn
  // the stream already drives the screen, and we refresh when it ends.
  const busyRef = useRef(false)
  busyRef.current = busy
  const { typing, mark, clear } = useTyping()
  const signalTyping = useTypingSignal()
  useLive(
    '/api/conversation/events',
    (e) => {
      if (e.type === 'typing') return mark(e.conversationId, e.name)
      clear(e.conversationId)
      if (!busyRef.current) void refresh()
    },
    () => {
      if (!busyRef.current && mode !== 'agent') void refresh()
    },
  )
  const someoneTyping = Object.values(typing)[0]

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever new content arrives
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, live])

  const send = useCallback(
    async (text: string, action: UserAction | null) => {
      if (busy || atLimit || !text.trim()) return
      setError(null)
      setMessages((m) => [
        ...m,
        {
          id: `tmp-${Date.now()}`,
          role: 'employee',
          authorName: null,
          text,
          cards: null,
          quickReplies: null,
          trace: null,
          createdAt: new Date().toISOString(),
        },
      ])
      setCount((c) => c + 1)
      setLive({ steps: [], text: '' })
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text, action: action ?? undefined }),
        })
        if (!res.ok) {
          const { error: msg } = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(msg ?? 'Falha ao enviar')
        }
        for await (const e of readSse(res)) {
          if (e.type === 'step') {
            setLive(
              (l) => l && { ...l, steps: [...l.steps.filter((s) => s.id !== e.step.id), e.step] },
            )
          } else if (e.type === 'text') {
            setLive((l) => l && { ...l, text: l.text + e.delta })
          } else if (e.type === 'error') {
            throw new Error(e.message)
          }
        }
        await refresh()
      } catch (e) {
        setError({ message: (e as Error).message, retry: { text, action } })
        await refresh()
      } finally {
        setLive(null)
        inputRef.current?.focus()
      }
    },
    [busy, atLimit, refresh],
  )

  const onAction: OnAction = (label, action) => void send(label, action)
  const lastAgent = [...messages].reverse().find((m) => m.role !== 'system')
  const liveReplies =
    mode === 'agent' && !busy && lastAgent?.role === 'agent' ? (lastAgent.quickReplies ?? []) : []

  // Keyboard shortcuts from the prototype: 1-9 pick an option, ⌘↵ confirms.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy || liveReplies.length === 0) return
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        const c = liveReplies.find((q) => q.action.kind === 'confirm')
        if (c) {
          e.preventDefault()
          void send(c.label, c.action)
        }
        return
      }
      const typing = document.activeElement === inputRef.current && draft.length > 0
      const n = Number(e.key)
      const opt = Number.isInteger(n) && n > 0 ? liveReplies[n - 1] : undefined
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && opt) {
        e.preventDefault()
        void send(opt.label, opt.action)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, liveReplies, draft, send])

  const submit = () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    void send(text, null)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 overflow-y-auto" aria-live="polite">
        <div className="mx-auto flex max-w-[840px] flex-col gap-5 px-4 pt-7 pb-2 sm:px-8">
          {messages.length === 0 && !busy && (
            <div className="flex flex-col gap-2 py-16 text-center">
              <h1 className="font-display text-4xl">Olá, {firstName}.</h1>
              <p className="text-ink-3">
                Descreva o problema de TI com suas palavras, ou pergunte sobre um chamado seu.
              </p>
            </div>
          )}
          {messages.map((m) => {
            if (m.role === 'system') return <SystemLine key={m.id} text={m.text} />
            if (m.role === 'employee')
              return (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[520px] rounded-[12px_12px_4px_12px] bg-ink px-4 py-2.5 text-[14.5px] whitespace-pre-wrap text-white">
                    {m.text}
                  </p>
                </div>
              )
            if (m.role === 'analyst')
              return (
                <div key={m.id} className="flex max-w-[600px] flex-col gap-1.5">
                  <p className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-3">
                    <Headset className="size-3.5" />{' '}
                    <b className="font-semibold text-ink">{m.authorName}</b> · Suporte
                  </p>
                  <p className="rounded-[4px_12px_12px_12px] border border-violet/30 bg-violet-soft px-4 py-3 text-[14.5px] whitespace-pre-wrap">
                    {m.text}
                  </p>
                </div>
              )
            return (
              <AgentBody
                key={m.id}
                text={m.text}
                steps={m.trace?.steps ?? []}
                cards={m.cards}
                quickReplies={m.quickReplies ?? []}
                trace={m.trace}
                interactive={m === lastAgent && liveReplies.length > 0}
                onAction={onAction}
              />
            )
          })}
          {live && (
            <AgentBody
              text={live.text}
              steps={live.steps}
              cards={null}
              quickReplies={[]}
              trace={null}
              interactive={false}
              streaming
            />
          )}
          {live && live.steps.length === 0 && !live.text && (
            <p className="inline-flex items-center gap-2 text-[12.5px] text-ink-3">
              <Loader2 className="size-3 animate-spin" /> pensando…
            </p>
          )}
          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-[13.5px] text-danger-text"
            >
              {error.message}
              <button
                type="button"
                onClick={() => void send(error.retry.text, error.retry.action)}
                className="inline-flex items-center gap-1.5 font-semibold"
              >
                <RotateCcw className="size-3.5" /> Tentar de novo
              </button>
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[840px] flex-col gap-1.5 px-4 pt-2.5 pb-4 sm:px-8">
        {mode === 'waiting_analyst' && (
          <Banner tone="warning">
            Você foi encaminhado a um analista. O assistente está pausado; pode escrever, a mensagem
            chega a quem for te atender.
          </Banner>
        )}
        {mode === 'analyst' && (
          <Banner tone="violet">{analystName ?? 'Um analista'} está atendendo você agora.</Banner>
        )}
        {someoneTyping && mode === 'analyst' && (
          <p className="text-[12.5px] text-violet-text" aria-live="polite">
            {someoneTyping} está digitando…
          </p>
        )}
        {atLimit ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-rule bg-desk px-4 py-3 text-[13.5px]">
            Você chegou ao limite de {initial.limit} mensagens nesta sessão.
            <form action={startNewConversation}>
              <button
                type="submit"
                className="h-9 rounded-lg bg-cta px-3.5 font-semibold text-white"
              >
                Nova conversa
              </button>
            </form>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
            className="flex items-end gap-2 rounded-xl border border-ink/12 bg-paper py-1.5 pr-1.5 pl-4 focus-within:border-primary"
          >
            <label htmlFor="composer" className="sr-only">
              Mensagem
            </label>
            <textarea
              id="composer"
              ref={inputRef}
              rows={1}
              value={draft}
              maxLength={2000}
              onChange={(e) => {
                setDraft(e.target.value)
                if (mode === 'waiting_analyst' || mode === 'analyst') signalTyping()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault()
                  submit()
                }
              }}
              placeholder="Escreva para o Nexo…"
              className="max-h-40 min-h-9 flex-1 resize-none bg-transparent py-1.5 text-[14.5px] outline-none placeholder:text-ink-3"
            />
            <button
              type="submit"
              disabled={busy || !draft.trim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-cta px-3 text-[13.5px] font-semibold text-white hover:bg-cta-hover disabled:opacity-40"
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ArrowUp className="size-3.5" />
              )}{' '}
              Enviar
            </button>
          </form>
        )}
        <p className="text-[12.5px] text-ink-3">
          {count}/{initial.limit} mensagens nesta sessão
        </p>
      </div>
    </div>
  )
}

function Banner({ tone, children }: { tone: 'warning' | 'violet'; children: React.ReactNode }) {
  const cls =
    tone === 'warning' ? 'bg-warning-soft text-warning-text' : 'bg-violet-soft text-violet-text'
  return <p className={`rounded-lg px-3 py-2 text-[13px] ${cls}`}>{children}</p>
}
