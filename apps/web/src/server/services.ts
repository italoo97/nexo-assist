import 'server-only'
import { createAgents, type NexoAgents } from '@nexo/agent'
import { createTicketClient } from '@nexo/ticket-client'

const env = (k: string) => {
  const v = process.env[k]
  if (!v) throw new Error(`${k} is required`)
  return v
}

export const ticketClient = (onRetry?: (attempt: number) => void) =>
  createTicketClient({
    baseUrl: env('TICKET_SERVICE_URL'),
    token: env('TICKET_SERVICE_TOKEN'),
    ...(onRetry ? { onRetry: ({ attempt }) => onRetry(attempt) } : {}),
  })

const g = globalThis as unknown as { __nexoAgents?: NexoAgents }
export const agents = () => {
  g.__nexoAgents ??= createAgents()
  return g.__nexoAgents
}

/** Serializes turns per conversation so two quick messages can't race on the agent state. */
const locks = new Map<string, Promise<unknown>>()
// ponytail: in-process lock, fine for a single instance; use a row lock (SELECT ... FOR UPDATE) when scaling out.
export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  locks.set(
    key,
    next.catch(() => undefined),
  )
  return next
}
