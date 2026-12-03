import { activeConversation, listMessages, MESSAGE_LIMIT } from '@/server/conversations'
import { getSession } from '@/server/session'

export const dynamic = 'force-dynamic'

/** Employee polling: picks up analyst replies and mode changes while the agent is paused. */
export async function GET() {
  const session = await getSession()
  if (session?.role !== 'employee')
    return Response.json({ error: 'Não autenticado' }, { status: 401 })
  const conv = await activeConversation(session.id)
  return Response.json({
    conversation: conv && {
      id: conv.id,
      mode: conv.mode,
      analystName: conv.analystName,
      employeeMessages: conv.employeeMessages,
    },
    messages: conv ? await listMessages(conv.id) : [],
    limit: MESSAGE_LIMIT,
  })
}
