import { sseStream } from '@/server/realtime'
import { getSession } from '@/server/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Console stream: analysts see every conversation, as the console list already does. */
export async function GET(req: Request) {
  const session = await getSession()
  if (session?.role !== 'analyst')
    return Response.json({ error: 'Não autenticado' }, { status: 401 })
  return sseStream(req, (e) => !(e.type === 'typing' && e.who === 'analyst'))
}
