import 'server-only'
import { EventEmitter } from 'node:events'
import pg from 'pg'

/**
 * Real-time fan-out for the chat and the console.
 *
 * Events only say *what changed* ("conversation X changed", "Ana is typing"): clients then
 * refetch through the normal routes, which check the session and the role. No message
 * content ever travels on the bus, so a subscriber can't receive data it may not read.
 *
 * With Postgres (deploy), events go through one LISTEN/NOTIFY channel, so every app
 * instance hears them. Without it (dev, PGlite in one process) the bus is in memory.
 */
export type RealtimeEvent =
  | { type: 'changed'; conversationId: string; employeeId: string }
  | {
      type: 'typing'
      conversationId: string
      employeeId: string
      who: 'employee' | 'analyst'
      name: string
    }

const PG_CHANNEL = 'nexo_events'

const g = globalThis as unknown as {
  __nexoBus?: { emitter: EventEmitter; client: Promise<pg.Client | null> }
}

function bus() {
  if (!g.__nexoBus) {
    const emitter = new EventEmitter().setMaxListeners(0)
    g.__nexoBus = { emitter, client: listen(emitter).catch(() => null) }
  }
  return g.__nexoBus
}

async function listen(emitter: EventEmitter): Promise<pg.Client | null> {
  const url = process.env.DATABASE_URL
  if (!url) return null
  const client = new pg.Client({ connectionString: url })
  client.on('notification', (n) => {
    if (n.payload) emitter.emit('event', JSON.parse(n.payload) as RealtimeEvent)
  })
  // Keep the emitter (SSE subscribers hang on it) and only reconnect the Postgres listener.
  // Clients also keep a slow polling fallback, so a gap here delays updates, never loses them.
  client.on('error', () => {
    setTimeout(() => {
      if (g.__nexoBus) g.__nexoBus.client = listen(emitter).catch(() => null)
    }, 2000)
  })
  await client.connect()
  await client.query(`LISTEN ${PG_CHANNEL}`)
  return client
}

export async function publish(event: RealtimeEvent): Promise<void> {
  const { emitter, client } = bus()
  const pgClient = await client.catch(() => null)
  if (pgClient)
    await pgClient.query('SELECT pg_notify($1, $2)', [PG_CHANNEL, JSON.stringify(event)])
  else emitter.emit('event', event)
}

export function subscribe(
  filter: (e: RealtimeEvent) => boolean,
  onEvent: (e: RealtimeEvent) => void,
) {
  const { emitter } = bus()
  const handler = (e: RealtimeEvent) => {
    if (filter(e)) onEvent(e)
  }
  emitter.on('event', handler)
  return () => emitter.off('event', handler)
}

/** A text/event-stream response fed by the bus, with keep-alives for proxies. */
export function sseStream(req: Request, filter: (e: RealtimeEvent) => boolean): Response {
  const encoder = new TextEncoder()
  let cleanup = () => {}
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          cleanup()
        }
      }
      send('retry: 3000\n\n')
      const unsubscribe = subscribe(filter, (e) => send(`data: ${JSON.stringify(e)}\n\n`))
      // Render and most proxies drop connections idle for ~60 s.
      const ping = setInterval(() => send(': ping\n\n'), 25_000)
      cleanup = () => {
        clearInterval(ping)
        unsubscribe()
      }
      req.signal.addEventListener('abort', () => {
        cleanup()
        try {
          controller.close()
        } catch {}
      })
    },
    cancel: () => cleanup(),
  })
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}
