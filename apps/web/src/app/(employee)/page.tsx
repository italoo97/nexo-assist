import { ChatView } from '@/components/chat/chat-view'
import type { ChatMessage } from '@/components/chat/types'
import { TopBar } from '@/components/top-bar'
import { activeConversation, listMessages, MESSAGE_LIMIT } from '@/server/conversations'
import { requireRole } from '@/server/session'

export const dynamic = 'force-dynamic'

const STATUS = {
  agent: ['Assistente online', 'bg-success-soft text-success-text', 'bg-success'],
  waiting_analyst: ['Aguardando analista', 'bg-warning-soft text-warning-text', 'bg-warning'],
  analyst: ['Com um analista', 'bg-violet-soft text-violet-text', 'bg-violet'],
  closed: ['Assistente online', 'bg-success-soft text-success-text', 'bg-success'],
} as const

export default async function ChatPage() {
  const s = await requireRole('employee')
  const conv = await activeConversation(s.id)
  const messages = conv ? await listMessages(conv.id) : []
  const mode = conv?.mode ?? 'agent'
  const [label, cls, dot] = STATUS[mode]
  return (
    <>
      <TopBar
        section="Atendimento"
        status={
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${cls}`}
          >
            <span className={`size-1.5 rounded-full ${dot}`} /> {label}
          </span>
        }
      />
      <div className="min-h-0 flex-1">
        <ChatView
          key={conv?.id ?? 'new'}
          firstName={s.name.split(' ')[0] ?? s.name}
          initial={{
            messages: JSON.parse(JSON.stringify(messages)) as ChatMessage[],
            mode,
            analystName: conv?.analystName ?? null,
            employeeMessages: conv?.employeeMessages ?? 0,
            limit: MESSAGE_LIMIT,
          }}
        />
      </div>
    </>
  )
}
