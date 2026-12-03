import { serve } from '@hono/node-server'
import { createApp } from './app'
import { openDb } from './db/client'
import { embeddingsFromEnv } from './embeddings'
import { seedIfEmpty, syncHelpCenter } from './seed'

const serviceToken = process.env.TICKET_SERVICE_TOKEN
if (!serviceToken) throw new Error('TICKET_SERVICE_TOKEN is required')

const log = (msg: string) => console.log(`[ticket-service] ${msg}`)

// Boot order matters on hosts that kill a service that does not open its port in time:
// only local, fast work happens before listen(); anything calling third parties runs after.
const db = await openDb({
  url: process.env.TICKET_DATABASE_URL,
  dataDir: process.env.TICKET_PGLITE_DIR ?? './data/tickets',
})
log('migrations ok')
if (await seedIfEmpty(db)) log('seeded employees and tickets')
const embeddings = embeddingsFromEnv()
log(`embeddings: ${embeddings.model}`)

const helpCenter: { state: 'syncing' | 'ready' | 'failed' } = { state: 'syncing' }
const app = createApp({
  db,
  embeddings,
  health: () => ({ helpCenter: helpCenter.state }),
  serviceToken,
  failureRate: Number(process.env.LEGACY_FAILURE_RATE ?? 0.05),
  outageMs: Number(process.env.LEGACY_OUTAGE_MS ?? 3000),
})
const port = Number(process.env.PORT ?? process.env.TICKET_SERVICE_PORT ?? 4000)
const server = serve({ fetch: app.fetch, port }, () => log(`listening on :${port}`))

// Help-center indexing in the background, retried with backoff: a slow or overloaded
// embedding provider delays search, never the service. Search returns nothing meanwhile.
void (async () => {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const { added, updated } = await syncHelpCenter(db, embeddings)
      helpCenter.state = 'ready'
      return log(`help center ready (${added} added, ${updated} re-embedded)`)
    } catch (e) {
      log(`help center sync failed (attempt ${attempt}): ${(e as Error).message}`)
      await new Promise((r) => setTimeout(r, Math.min(60_000, 5_000 * 2 ** attempt)))
    }
  }
  helpCenter.state = 'failed'
})()

// PGlite allows a single process per data dir: always close it, or a restart (tsx watch) finds it busy.
const shutdown = () => {
  server.close()
  const client = (
    db as unknown as { $client: { close?: () => Promise<void>; end?: () => Promise<void> } }
  ).$client
  void (client.close?.() ?? client.end?.())?.finally(() => process.exit(0))
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
