import { sseStream } from '@/server/realtime'
import { getSession } from '@/server/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Employee stream: only events about this employee's own conversations. */
export async function GET(req: Request) {
  const session = await getSession()
  if (session?.role !== 'employee')
    return Response.json({ error: 'Não autenticado' }, { status: 401 })
  return sseStream(
    req,
    (e) => e.employeeId === session.id && !(e.type === 'typing' && e.who === 'employee'),
  )
}
