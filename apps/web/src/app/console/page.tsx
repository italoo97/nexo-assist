import { ConsoleView } from '@/components/console/console-view'
import { requireRole } from '@/server/session'

export const dynamic = 'force-dynamic'

export default async function ConsolePage() {
  const me = await requireRole('analyst')
  return <ConsoleView me={{ id: me.id, name: me.name, team: me.team }} />
}
