'use server'

import { revalidatePath } from 'next/cache'
import { activeConversation, updateConversation } from '@/server/conversations'
import { requireRole } from '@/server/session'

/** Ends the current session's conversation (e.g. after the 30-message limit). */
export async function startNewConversation() {
  const s = await requireRole('employee')
  const c = await activeConversation(s.id)
  if (c) await updateConversation(c.id, { mode: 'closed', pending: null })
  revalidatePath('/')
}
