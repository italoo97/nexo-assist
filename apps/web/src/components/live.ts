'use client'

import { useEffect, useRef, useState } from 'react'

export type LiveEvent =
  | { type: 'changed'; conversationId: string }
  | { type: 'typing'; conversationId: string; who: 'employee' | 'analyst'; name: string }

/**
 * Server-sent events with a slow polling safety net: EventSource reconnects on its own,
 * and `onFallback` still runs every 30 s in case a proxy silently dropped the stream.
 */
export function useLive(url: string, onEvent: (e: LiveEvent) => void, onFallback: () => void) {
  const handlers = useRef({ onEvent, onFallback })
  handlers.current = { onEvent, onFallback }
  useEffect(() => {
    const source = new EventSource(url)
    source.onmessage = (m) => handlers.current.onEvent(JSON.parse(m.data) as LiveEvent)
    const fallback = setInterval(() => handlers.current.onFallback(), 30_000)
    return () => {
      source.close()
      clearInterval(fallback)
    }
  }, [url])
}

/** Who is typing per conversation; an entry expires 4 s after the last typing event. */
export function useTyping() {
  const [typing, setTyping] = useState<Record<string, string>>({})
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const mark = (conversationId: string, name: string) => {
    setTyping((t) => ({ ...t, [conversationId]: name }))
    clearTimeout(timers.current[conversationId])
    timers.current[conversationId] = setTimeout(() => {
      setTyping(({ [conversationId]: _, ...rest }) => rest)
    }, 4000)
  }
  const clear = (conversationId: string) => setTyping(({ [conversationId]: _, ...rest }) => rest)
  return { typing, mark, clear }
}

/** Announces "typing" at most once every 3 s while the user types. */
export function useTypingSignal(conversationId?: string) {
  const last = useRef(0)
  return () => {
    if (Date.now() - last.current < 3000) return
    last.current = Date.now()
    void fetch('/api/typing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(conversationId ? { conversationId } : {}),
    }).catch(() => {})
  }
}
