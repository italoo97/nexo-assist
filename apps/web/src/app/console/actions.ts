'use server'

import type { Ticket } from '@nexo/domain'
import { z } from 'zod'
import type { ChatMessage } from '@/components/chat/types'
import type { ConsoleTab } from '@/server/console-queue'
import {
  addMessage,
  getConversation,
  listForConsole,
  listMessages,
  transition,
} from '@/server/conversations'
import { ticketClient } from '@/server/services'
import { requireRole } from '@/server/session'

const plain = <T>(v: T) => JSON.parse(JSON.stringify(v)) as T

export async function listConversations(tab: ConsoleTab, q: string) {
  const me = await requireRole('analyst')
  return plain(await listForConsole(me.id, tab, q.slice(0, 100)))
}
export type ConsoleList = Awaited<ReturnType<typeof listConversations>>

export async function conversationDetail(id: string) {
  const me = await requireRole('analyst')
  const conversation = await getConversation(id)
  if (!conversation) return null
  const [msgs, tickets] = await Promise.all([
    listMessages(id),
    ticketClient()
      .listTickets(me.id, { requester: conversation.employeeId })
      .then((t): Ticket[] | null => t)
      .catch(() => null), // legacy system down: the console still works, the panel says so
  ])
  return plain({
    conversation,
    messages: msgs as unknown as ChatMessage[],
    tickets,
    me: { id: me.id, name: me.name },
  })
}
export type ConsoleDetail = NonNullable<Awaited<ReturnType<typeof conversationDetail>>>

export async function changeMode(id: string, op: 'takeover' | 'release' | 'close') {
  const me = await requireRole('analyst')
  return transition(id, op, me)
}

export async function sendAnalystMessage(id: string, text: string) {
  const me = await requireRole('analyst')
  const body = z.string().trim().min(1).max(2000).parse(text)
  const c = await getConversation(id)
  // Only the analyst who took the conversation can write in it.
  if (c?.mode !== 'analyst' || c.analystId !== me.id) return false
  await addMessage({ conversationId: id, role: 'analyst', authorName: me.name, text: body })
  return true
}
