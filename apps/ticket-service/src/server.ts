import { serve } from '@hono/node-server'
import { createApp } from './app'
import { openDb } from './db/client'
import { embeddingsFromEnv } from './embeddings'
import { reembedIfModelChanged, seedIfEmpty } from './seed'

const serviceToken = process.env.TICKET_SERVICE_TOKEN
if (!serviceToken) throw new Error('TICKET_SERVICE_TOKEN is required')

const db = await openDb({
  url: process.env.TICKET_DATABASE_URL,
  dataDir: process.env.TICKET_PGLITE_DIR ?? './data/tickets',
})
const embeddings = embeddingsFromEnv()
if (await seedIfEmpty(db, embeddings)) console.log('[ticket-service] seeded sample data')
const reembedded = await reembedIfModelChanged(db, embeddings)
if (reembedded)
  console.log(`[ticket-service] re-embedded ${reembedded} articles with ${embeddings.model}`)

const app = createApp({
  db,
  embeddings,
  serviceToken,
  failureRate: Number(process.env.LEGACY_FAILURE_RATE ?? 0.05),
  outageMs: Number(process.env.LEGACY_OUTAGE_MS ?? 3000),
})
const port = Number(process.env.PORT ?? process.env.TICKET_SERVICE_PORT ?? 4000)
const server = serve({ fetch: app.fetch, port }, () =>
  console.log(`[ticket-service] http://localhost:${port}`),
)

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
