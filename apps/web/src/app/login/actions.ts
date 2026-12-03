'use server'

import { TicketServiceError } from '@nexo/ticket-client'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { allow, ticketClient } from '@/server/services'
import { clearSession, setSession } from '@/server/session'

const Form = z.object({
  email: z
    .email('Informe um e-mail válido')
    .trim()
    .toLowerCase()
    .endsWith('@nexo.com.br', 'Use seu e-mail corporativo @nexo.com.br'),
  password: z.string().min(1, 'Informe a senha'),
  remember: z.string().optional(),
})

export type LoginState = { error: string | null; email: string }

/** Demo auth: any password is accepted for employees in the sample data (PRD, Tela 1). */
export async function login(_: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get('email') ?? '')
  const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
  if (!allow(`login:${ip}`, 10, 60_000))
    return { error: 'Muitas tentativas. Aguarde um minuto.', email }
  const parsed = Form.safeParse(Object.fromEntries(form))
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Dados inválidos', email }
  let target: string
  try {
    const e = await ticketClient().employeeByEmail(parsed.data.email)
    await setSession(
      {
        id: e.id,
        name: e.name,
        email: e.email,
        department: e.department,
        role: e.role,
        team: e.team,
      },
      parsed.data.remember === 'on',
    )
    target = e.role === 'analyst' ? '/console' : '/'
  } catch (err) {
    if (err instanceof TicketServiceError && err.status === 404)
      return { error: 'E-mail não encontrado na Nexo.', email }
    return { error: 'Não foi possível entrar agora. Tente de novo em instantes.', email }
  }
  redirect(target)
}

export async function logout() {
  await clearSession()
  redirect('/login')
}
