import type { Card, QuickReply, TraceStep, TurnTrace, UserAction } from '@nexo/agent'

export type MessageRole = 'employee' | 'agent' | 'analyst' | 'system'

/** A message as the browser sees it (dates serialized). */
export interface ChatMessage {
  id: number | string
  role: MessageRole
  authorName: string | null
  text: string
  cards: Card[] | null
  quickReplies: QuickReply[] | null
  trace: TurnTrace | null
  createdAt: string
}

export type ConversationMode = 'agent' | 'waiting_analyst' | 'analyst' | 'closed'
export type OnAction = (label: string, action: UserAction) => void
export type { Card, QuickReply, TraceStep, TurnTrace, UserAction }
