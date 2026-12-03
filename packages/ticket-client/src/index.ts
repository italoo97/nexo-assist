import type { SupportTeam, Ticket, TicketDraft } from '@nexo/domain'

export interface Employee {
  id: string
  name: string
  email: string
  department: string
  role: 'employee' | 'analyst'
  team: SupportTeam | null
}
export interface TicketUpdate {
  id: number
  kind: 'created' | 'comment' | 'reopened' | 'transferred'
  body: string
  authorId: string
  createdAt: string
}
export interface Article {
  id: string
  title: string
  body: string
  score: number
  /** Above the service's threshold for the embedding model in use. */
  relevant: boolean
}

export class TicketServiceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'TicketServiceError'
  }
  /** 5xx, timeouts and network errors are worth retrying; 4xx are answers. */
  get retryable() {
    return this.status === 0 || this.status >= 500
  }
}

export interface ClientOptions {
  baseUrl: string
  token: string
  timeoutMs?: number
  /** Attempts in total. Backoff 500ms, 1s, 2s rides out the legacy system's ~3s outages. */
  attempts?: number
  onRetry?: (info: { attempt: number; error: TicketServiceError }) => void
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** HTTP client for the legacy service desk, always acting as one employee or analyst. */
export function createTicketClient(opts: ClientOptions) {
  const { baseUrl, token, timeoutMs = 4000, attempts = 4, onRetry } = opts

  async function request<T>(
    actorId: string | null,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(`${baseUrl}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            ...(actorId ? { 'x-actor-id': actorId } : {}),
            ...headers,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok) {
          const { error } = (await res.json().catch(() => ({ error: res.statusText }))) as {
            error?: string
          }
          throw new TicketServiceError(res.status, error ?? res.statusText)
        }
        return (await res.json()) as T
      } catch (e) {
        const error =
          e instanceof TicketServiceError ? e : new TicketServiceError(0, (e as Error).message)
        if (!error.retryable || attempt >= attempts) throw error
        onRetry?.({ attempt, error })
        await sleep(500 * 2 ** (attempt - 1) + Math.random() * 100)
      }
    }
  }

  return {
    employeeByEmail: (email: string) =>
      request<Employee>(null, 'GET', `/employees/by-email/${encodeURIComponent(email)}`),
    /** `requester` defaults to the actor; only analysts may pass someone else. */
    listTickets: (actorId: string, opts: { scope?: 'open' | 'all'; requester?: string } = {}) => {
      const q = new URLSearchParams({
        scope: opts.scope ?? 'all',
        ...(opts.requester ? { requester: opts.requester } : {}),
      })
      return request<Ticket[]>(actorId, 'GET', `/tickets?${q}`)
    },
    getTicket: (actorId: string, id: string) =>
      request<Ticket & { updates: TicketUpdate[] }>(
        actorId,
        'GET',
        `/tickets/${encodeURIComponent(id)}`,
      ),
    createTicket: (actorId: string, draft: TicketDraft, idempotencyKey: string) =>
      request<Ticket>(actorId, 'POST', '/tickets', draft, { 'idempotency-key': idempotencyKey }),
    addComment: (actorId: string, id: string, body: string) =>
      request<Ticket>(actorId, 'POST', `/tickets/${encodeURIComponent(id)}/comments`, { body }),
    reopen: (actorId: string, id: string, reason: string) =>
      request<Ticket>(actorId, 'POST', `/tickets/${encodeURIComponent(id)}/reopen`, { reason }),
    transfer: (actorId: string, id: string, team: SupportTeam, summary: string) =>
      request<Ticket>(actorId, 'POST', `/tickets/${encodeURIComponent(id)}/transfer`, {
        team,
        summary,
      }),
    searchKb: (actorId: string, q: string) =>
      request<Article[]>(actorId, 'GET', `/kb/search?${new URLSearchParams({ q })}`),
  }
}

export type TicketClient = ReturnType<typeof createTicketClient>
