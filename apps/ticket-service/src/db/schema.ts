import { index, pgSequence, pgTable, serial, text, timestamp, vector } from 'drizzle-orm/pg-core'

export const EMBEDDING_DIMENSIONS = 384 // e5-small natively; Gemini is asked for 384 too

export const employees = pgTable('employees', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  department: text('department').notNull(),
  role: text('role', { enum: ['employee', 'analyst'] }).notNull(),
  team: text('team', { enum: ['N1', 'N2'] }), // analysts only
})

export const incSeq = pgSequence('inc_seq', { startWith: 20520 })
export const reqSeq = pgSequence('req_seq', { startWith: 10470 })

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

export const tickets = pgTable(
  'tickets',
  {
    id: text('id').primaryKey(),
    type: text('type', { enum: ['INC', 'REQ'] }).notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    category: text('category', {
      enum: ['access', 'network_vpn', 'hardware', 'software', 'email', 'other'],
    }).notNull(),
    priority: text('priority', { enum: ['critical', 'high', 'medium', 'low'] }).notNull(),
    affected: text('affected', { enum: ['me', 'team', 'company'] }).notNull(),
    status: text('status', {
      enum: ['awaiting_analyst', 'in_progress', 'approved', 'resolved', 'closed'],
    }).notNull(),
    requesterId: text('requester_id')
      .notNull()
      .references(() => employees.id),
    assignedTeam: text('assigned_team', { enum: ['N1', 'N2'] }),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    resolvedAt: ts('resolved_at'),
    /** Lets clients retry a create safely when the legacy system times out. */
    idempotencyKey: text('idempotency_key').unique(),
  },
  (t) => [index('tickets_requester_idx').on(t.requesterId)],
)

export const ticketUpdates = pgTable(
  'ticket_updates',
  {
    id: serial('id').primaryKey(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => tickets.id),
    authorId: text('author_id')
      .notNull()
      .references(() => employees.id),
    kind: text('kind', { enum: ['created', 'comment', 'reopened', 'transferred'] }).notNull(),
    body: text('body').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('ticket_updates_ticket_idx').on(t.ticketId)],
)

export const articles = pgTable(
  'articles',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    /** Model that produced `embedding`; a different model means re-embedding. */
    embeddingModel: text('embedding_model').notNull().default('intfloat/multilingual-e5-small'),
  },
  (t) => [index('articles_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops'))],
)
