import 'server-only'
import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import { type ConsoleTab, inTab, needsAttention, sortQueue, tabCounts } from './console-queue'
import { getDb } from './db'
import { publish } from './realtime'
import {
  type Conversation,
  type ConversationMode,
  conversations,
  type Message,
  messages,
} from './schema'
import type { Session } from './session'

export const MESSAGE_LIMIT = 30

export async function activeConversation(employeeId: string): Promise<Conversation | null> {
  const db = await getDb()
  const [c] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.employeeId, employeeId), ne(conversations.mode, 'closed')))
    .orderBy(desc(conversations.updatedAt))
    .limit(1)
  return c ?? null
}

export async function startConversation(s: Session): Promise<Conversation> {
  const db = await getDb()
  const [c] = await db
    .insert(conversations)
    .values({
      id: randomUUID(),
      employeeId: s.id,
      employeeName: s.name,
      employeeEmail: s.email,
      department: s.department,
    })
    .returning()
  if (!c) throw new Error('could not start conversation')
  return c
}

export async function getConversation(id: string): Promise<Conversation | null> {
  const db = await getDb()
  const [c] = await db.select().from(conversations).where(eq(conversations.id, id))
  return c ?? null
}

export async function listMessages(conversationId: string): Promise<Message[]> {
  const db = await getDb()
  return db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.id))
}

export async function addMessage(m: typeof messages.$inferInsert): Promise<Message> {
  const db = await getDb()
  const [row] = await db.insert(messages).values(m).returning()
  await db
    .update(conversations)
    .set({
      updatedAt: new Date(),
      ...(m.role === 'employee'
        ? { employeeMessages: sql`${conversations.employeeMessages} + 1` }
        : {}),
    })
    .where(eq(conversations.id, m.conversationId))
  if (!row) throw new Error('could not save message')
  await notifyChanged(m.conversationId)
  return row
}

/** Every write goes through addMessage/updateConversation, so every change is announced here. */
async function notifyChanged(conversationId: string) {
  const db = await getDb()
  const [c] = await db
    .select({ employeeId: conversations.employeeId })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  // Best effort: real-time is a convenience, the write already succeeded.
  if (c) {
    await publish({ type: 'changed', conversationId, employeeId: c.employeeId }).catch((e) =>
      console.error('[realtime]', e),
    )
  }
}

export async function updateConversation(
  id: string,
  patch: Partial<typeof conversations.$inferInsert>,
) {
  const db = await getDb()
  await db
    .update(conversations)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(conversations.id, id))
  await notifyChanged(id)
}

// ---------- analyst console ----------

export async function listForConsole(analystId: string, tab: ConsoleTab, q: string) {
  const db = await getDb()
  const rows = await db
    .select()
    .from(conversations)
    .orderBy(desc(conversations.updatedAt))
    .limit(200)
  const last = await db
    .selectDistinctOn([messages.conversationId], {
      conversationId: messages.conversationId,
      text: messages.text,
      role: messages.role,
    })
    .from(messages)
    .orderBy(messages.conversationId, desc(messages.id))
  const lastBy = new Map(last.map((m) => [m.conversationId, m]))
  // Employee messages after the last reply (agent or analyst): the "unread" badge.
  const unreadRows = (await db.execute(sql`
    select m.conversation_id as id, count(*)::int as unread
    from messages m
    where m.role = 'employee'
      and m.id > coalesce((
        select max(r.id) from messages r
        where r.conversation_id = m.conversation_id and r.role in ('agent', 'analyst')
      ), 0)
    group by m.conversation_id
  `)) as unknown as { rows: { id: string; unread: number }[] }
  const unreadBy = new Map(unreadRows.rows.map((r) => [r.id, Number(r.unread)]))

  const entries = rows.map((c) => ({
    ...c,
    last: lastBy.get(c.id) ?? null,
    unread: unreadBy.get(c.id) ?? 0,
    waitingSince: c.handoff?.at ?? null,
  }))
  const needle = q.trim().toLowerCase()
  const items = sortQueue(
    entries
      .filter((c) => inTab(c, tab, analystId))
      .filter(
        (c) =>
          !needle ||
          c.employeeName.toLowerCase().includes(needle) ||
          c.handoff?.ticketId?.toLowerCase().includes(needle) ||
          c.last?.text.toLowerCase().includes(needle),
      ),
    analystId,
  ).map((c) => ({ ...c, attention: needsAttention(c, analystId) }))
  return { items, counts: tabCounts(entries, analystId) }
}

const ALLOWED: Record<'takeover' | 'release' | 'close', ConversationMode[]> = {
  takeover: ['waiting_analyst', 'agent'],
  release: ['waiting_analyst', 'analyst'],
  close: ['waiting_analyst', 'analyst', 'agent'],
}

/** Analyst state transitions. Each one leaves a system line in the conversation history. */
export async function transition(id: string, op: keyof typeof ALLOWED, analyst: Session) {
  const c = await getConversation(id)
  if (!c || !ALLOWED[op].includes(c.mode)) return false
  const time = new Date().toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
  })
  if (op === 'takeover') {
    await updateConversation(id, {
      mode: 'analyst',
      analystId: analyst.id,
      analystName: analyst.name,
    })
    await addMessage({
      conversationId: id,
      role: 'system',
      text: `${analyst.name} assumiu · agent pausado · ${time}`,
    })
  } else if (op === 'release') {
    // Fresh start for the agent: whatever it was waiting on may no longer be true.
    await updateConversation(id, {
      mode: 'agent',
      pending: null,
      handoff: null,
      analystId: null,
      analystName: null,
    })
    await addMessage({
      conversationId: id,
      role: 'system',
      text: `${analyst.name} devolveu ao agent · ${time}`,
    })
  } else {
    await updateConversation(id, { mode: 'closed', pending: null })
    await addMessage({
      conversationId: id,
      role: 'system',
      text: `Atendimento encerrado por ${analyst.name} · ${time}`,
    })
  }
  return true
}

/** Real numbers for the login showcase (the prototype's are illustrative). */
export async function publicStats() {
  const db = await getDb()
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      handedOff: sql<number>`count(*) filter (where ${conversations.handoff} is not null)::int`,
      waiting: sql<number>`count(*) filter (where ${conversations.mode} = 'waiting_analyst')::int`,
    })
    .from(conversations)
  const [lat] = await db
    .select({ ms: sql<number | null>`avg((${messages.trace}->>'latencyMs')::int)` })
    .from(messages)
    .where(eq(messages.role, 'agent'))
  return {
    avgResponseS: lat?.ms ? Math.max(1, Math.round(Number(lat.ms) / 1000)) : null,
    noQueuePct: row?.total ? Math.round(((row.total - row.handedOff) / row.total) * 100) : null,
    waiting: row?.waiting ?? 0,
  }
}
