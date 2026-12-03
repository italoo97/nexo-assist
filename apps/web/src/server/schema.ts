import type { Card, Handoff, Pending, QuickReply, TurnTrace } from '@nexo/agent'
import { index, integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core'

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/**
 * agent           → the agent answers
 * waiting_analyst → handed off, agent paused, nobody took it yet
 * analyst         → an analyst is answering, agent paused
 * closed          → finished; the employee's next message starts a new conversation
 */
export type ConversationMode = 'agent' | 'waiting_analyst' | 'analyst' | 'closed'

export const conversations = pgTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id').notNull(),
    employeeName: text('employee_name').notNull(),
    employeeEmail: text('employee_email').notNull(),
    department: text('department').notNull(),
    mode: text('mode').$type<ConversationMode>().notNull().default('agent'),
    /** Agent state between turns: draft awaiting confirmation, question asked, etc. */
    pending: jsonb('pending').$type<Pending | null>(),
    handoff: jsonb('handoff').$type<(Handoff & { confidence: number; at: string }) | null>(),
    analystId: text('analyst_id'),
    analystName: text('analyst_name'),
    employeeMessages: integer('employee_messages').notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('conversations_employee_idx').on(t.employeeId),
    index('conversations_updated_idx').on(t.updatedAt),
  ],
)

export type MessageRole = 'employee' | 'agent' | 'analyst' | 'system'

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id),
    role: text('role').$type<MessageRole>().notNull(),
    authorName: text('author_name'),
    text: text('text').notNull(),
    cards: jsonb('cards').$type<Card[]>(),
    quickReplies: jsonb('quick_replies').$type<QuickReply[]>(),
    /** What the agent understood, did and why: the transparency record of each answer. */
    trace: jsonb('trace').$type<TurnTrace>(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('messages_conversation_idx').on(t.conversationId)],
)

export type Conversation = typeof conversations.$inferSelect
export type Message = typeof messages.$inferSelect
