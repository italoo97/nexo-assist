import { canReopen, isOpen, SupportTeam, TicketDraft } from '@nexo/domain'
import { and, cosineDistance, desc, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import type { Db } from './db/client'
import { articles, employees, incSeq, reqSeq, tickets, ticketUpdates } from './db/schema'
import type { Embeddings } from './embeddings'

export interface AppDeps {
  db: Db
  embeddings: Embeddings
  /** Extra fields for /health (e.g. help-center indexing state). */
  health?: () => Record<string, unknown>
  serviceToken: string
  /** Chance that a request starts a short outage (simulates the flaky legacy system). */
  failureRate?: number
  outageMs?: number
  now?: () => Date
}

type Actor = typeof employees.$inferSelect
type Env = { Variables: { actor: Actor } }

const parse = <T extends z.ZodType>(schema: T, data: unknown): z.infer<T> => {
  const r = schema.safeParse(data)
  if (!r.success) throw new HTTPException(400, { message: z.prettifyError(r.error) })
  return r.data
}

const notFound = () => new HTTPException(404, { message: 'Chamado não encontrado' })

export function createApp({
  db,
  embeddings,
  health = () => ({}),
  serviceToken,
  failureRate = 0,
  outageMs = 3000,
  now = () => new Date(),
}: AppDeps) {
  const app = new Hono<Env>()
  let downUntil = 0

  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
    console.error(err)
    return c.json({ error: 'Erro interno' }, 500)
  })

  app.get('/health', (c) => c.json({ ok: true, ...health() }))

  // Legacy system: every now and then it is down for a few seconds.
  app.use('*', async (c, next) => {
    const t = Date.now()
    // A new outage starts by chance; requests during it fail without extending it.
    if (t >= downUntil && Math.random() < failureRate) downUntil = t + outageMs
    if (t < downUntil) return c.json({ error: 'Sistema de chamados indisponível' }, 503)
    await next()
  })

  // Only our backend talks to this service; the employee's identity comes from its session.
  app.use('*', async (c, next) => {
    if (c.req.header('authorization') !== `Bearer ${serviceToken}`)
      throw new HTTPException(401, { message: 'Não autorizado' })
    await next()
  })

  app.get('/employees/by-email/:email', async (c) => {
    const [e] = await db
      .select()
      .from(employees)
      .where(eq(employees.email, c.req.param('email').toLowerCase()))
    if (!e) throw new HTTPException(404, { message: 'Funcionário não encontrado' })
    return c.json(e)
  })

  app.use('*', async (c, next) => {
    const id = c.req.header('x-actor-id')
    const [actor] = id ? await db.select().from(employees).where(eq(employees.id, id)) : []
    if (!actor) throw new HTTPException(401, { message: 'Ator desconhecido' })
    c.set('actor', actor)
    await next()
  })

  /** Privacy (Anexo A): a ticket is visible only to its requester and to analysts. */
  const loadVisible = async (actor: Actor, id: string) => {
    const [t] = await db.select().from(tickets).where(eq(tickets.id, id))
    // 404, not 403: don't even confirm that someone else's ticket exists.
    if (!t || (t.requesterId !== actor.id && actor.role !== 'analyst')) throw notFound()
    return t
  }

  const addUpdate = (
    ticketId: string,
    authorId: string,
    kind: (typeof ticketUpdates.$inferInsert)['kind'],
    body: string,
  ) => db.insert(ticketUpdates).values({ ticketId, authorId, kind, body, createdAt: now() })

  app.get('/tickets', async (c) => {
    const actor = c.get('actor')
    const requester = c.req.query('requester') ?? actor.id
    if (requester !== actor.id && actor.role !== 'analyst') throw notFound()
    const rows = await db
      .select()
      .from(tickets)
      .where(eq(tickets.requesterId, requester))
      .orderBy(desc(tickets.updatedAt))
    return c.json(c.req.query('scope') === 'open' ? rows.filter(isOpen) : rows)
  })

  app.get('/tickets/:id', async (c) => {
    const t = await loadVisible(c.get('actor'), c.req.param('id'))
    const updates = await db
      .select()
      .from(ticketUpdates)
      .where(eq(ticketUpdates.ticketId, t.id))
      .orderBy(ticketUpdates.createdAt)
    return c.json({ ...t, updates })
  })

  app.post('/tickets', async (c) => {
    const actor = c.get('actor')
    const draft = parse(TicketDraft, await c.req.json())
    const key = c.req.header('idempotency-key')
    if (key) {
      const [existing] = await db
        .select()
        .from(tickets)
        .where(and(eq(tickets.idempotencyKey, key), eq(tickets.requesterId, actor.id)))
      if (existing) return c.json(existing, 200)
    }
    const seq = draft.type === 'INC' ? incSeq : reqSeq
    // seqName is a constant from the schema, never user input.
    const result = (await db.execute(
      sql`select nextval(${sql.raw(`'${seq.seqName}'`)})::int as n`,
    )) as unknown as { rows: [{ n: number }] }
    const { n } = result.rows[0]
    const at = now()
    const [created] = await db
      .insert(tickets)
      .values({
        ...draft,
        id: `${draft.type}-${n}`,
        status: 'awaiting_analyst',
        requesterId: actor.id,
        assignedTeam: 'N1',
        createdAt: at,
        updatedAt: at,
        idempotencyKey: key ?? null,
      })
      .returning()
    if (!created) throw new HTTPException(500)
    await addUpdate(created.id, actor.id, 'created', draft.description)
    return c.json(created, 201)
  })

  app.post('/tickets/:id/comments', async (c) => {
    const actor = c.get('actor')
    const t = await loadVisible(actor, c.req.param('id'))
    const { body } = parse(
      z.object({ body: z.string().trim().min(3).max(4000) }),
      await c.req.json(),
    )
    if (!isOpen(t))
      throw new HTTPException(409, { message: 'Chamado encerrado: reabra antes de complementar' })
    await addUpdate(t.id, actor.id, 'comment', body)
    const [updated] = await db
      .update(tickets)
      .set({ updatedAt: now() })
      .where(eq(tickets.id, t.id))
      .returning()
    return c.json(updated)
  })

  app.post('/tickets/:id/reopen', async (c) => {
    const actor = c.get('actor')
    const t = await loadVisible(actor, c.req.param('id'))
    const { reason } = parse(
      z.object({ reason: z.string().trim().min(3).max(4000) }),
      await c.req.json(),
    )
    if (!canReopen(t, now()))
      throw new HTTPException(409, {
        message: 'Só é possível reabrir chamados resolvidos há até 7 dias',
      })
    await addUpdate(t.id, actor.id, 'reopened', reason)
    const [updated] = await db
      .update(tickets)
      .set({ status: 'awaiting_analyst', resolvedAt: null, updatedAt: now() })
      .where(eq(tickets.id, t.id))
      .returning()
    return c.json(updated)
  })

  app.post('/tickets/:id/transfer', async (c) => {
    const actor = c.get('actor')
    const t = await loadVisible(actor, c.req.param('id'))
    const { team, summary } = parse(
      z.object({ team: SupportTeam, summary: z.string().trim().min(10).max(4000) }),
      await c.req.json(),
    )
    await addUpdate(t.id, actor.id, 'transferred', summary)
    const [updated] = await db
      .update(tickets)
      .set({ assignedTeam: team, updatedAt: now() })
      .where(eq(tickets.id, t.id))
      .returning()
    return c.json(updated)
  })

  app.get('/kb/search', async (c) => {
    const { q, limit } = parse(
      z.object({
        q: z.string().trim().min(2).max(500),
        limit: z.coerce.number().int().min(1).max(5).default(3),
      }),
      c.req.query(),
    )
    const similarity = sql<number>`1 - (${cosineDistance(articles.embedding, await embeddings.embed(q, 'query'))})`
    const rows = await db
      .select({ id: articles.id, title: articles.title, body: articles.body, score: similarity })
      .from(articles)
      .orderBy(desc(similarity))
      .limit(limit)
    // The service owns the relevance cut: each embedding model has its own score scale.
    return c.json(
      rows.map((r) => ({
        ...r,
        score: Number(r.score),
        relevant: Number(r.score) >= embeddings.minScore,
      })),
    )
  })

  return app
}
