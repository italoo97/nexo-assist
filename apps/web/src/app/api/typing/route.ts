import { z } from 'zod'
import { activeConversation, getConversation } from '@/server/conversations'
import { publish } from '@/server/realtime'
import { allow } from '@/server/services'
import { getSession } from '@/server/session'

export const runtime = 'nodejs'

const Body = z.object({ conversationId: z.string().max(64).optional() })

/** "Digitando…": not persisted, only announced to the other side of a human conversation. */
export async function POST(req: Request) {
  const session = await getSession()
  if (!session) return Response.json({ error: 'Não autenticado' }, { status: 401 })
  if (!allow(`typing:${session.id}`, 30, 60_000)) return new Response(null, { status: 204 })
  const { conversationId } = Body.parse(await req.json().catch(() => ({})))

  const conv =
    session.role === 'employee'
      ? await activeConversation(session.id)
      : conversationId
        ? await getConversation(conversationId)
        : null
  // Employees: only their own conversation while a person is involved. Analysts: only the one they took.
  const allowed =
    session.role === 'employee'
      ? conv && conv.mode !== 'agent' && conv.mode !== 'closed'
      : conv?.mode === 'analyst' && conv.analystId === session.id
  if (!conv || !allowed) return new Response(null, { status: 204 })

  await publish({
    type: 'typing',
    conversationId: conv.id,
    employeeId: conv.employeeId,
    who: session.role,
    name: session.name,
  })
  return new Response(null, { status: 204 })
}
