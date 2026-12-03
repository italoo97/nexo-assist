import { serve } from '@hono/node-server'
import { createApp } from './app'
import { openDb } from './db/client'
import { embed } from './embeddings'
import { seedIfEmpty } from './seed'

const serviceToken = process.env.TICKET_SERVICE_TOKEN
if (!serviceToken) throw new Error('TICKET_SERVICE_TOKEN is required')

const db = await openDb({
  url: process.env.TICKET_DATABASE_URL,
  dataDir: process.env.TICKET_PGLITE_DIR ?? './data/tickets',
})
if (await seedIfEmpty(db, embed)) console.log('[ticket-service] seeded sample data')

const app = createApp({
  db,
  embed,
  serviceToken,
  failureRate: Number(process.env.LEGACY_FAILURE_RATE ?? 0.05),
  outageMs: Number(process.env.LEGACY_OUTAGE_MS ?? 3000),
})
const port = Number(process.env.TICKET_SERVICE_PORT ?? 4000)
serve({ fetch: app.fetch, port }, () => console.log(`[ticket-service] http://localhost:${port}`))
