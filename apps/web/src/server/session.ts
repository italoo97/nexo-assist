import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

export interface Session {
  id: string
  name: string
  email: string
  department: string
  role: 'employee' | 'analyst'
  team: 'N1' | 'N2' | null
}

const COOKIE = 'nexo_session'
const MAX_AGE = 60 * 60 * 12

function secret() {
  const s = process.env.SESSION_SECRET
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (32+ chars)')
  return s
}

const sign = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url')

/** Stateless signed cookie: payload.signature. Tampering breaks the HMAC. */
export async function setSession(s: Session, remember: boolean) {
  const payload = Buffer.from(JSON.stringify({ ...s, exp: Date.now() + MAX_AGE * 1000 })).toString(
    'base64url',
  )
  ;(await cookies()).set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    ...(remember ? { maxAge: MAX_AGE } : {}),
  })
}

export async function getSession(): Promise<Session | null> {
  const raw = (await cookies()).get(COOKIE)?.value
  const [payload, sig] = raw?.split('.') ?? []
  if (!payload || !sig) return null
  const expected = Buffer.from(sign(payload))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Session & { exp: number }
  if (data.exp < Date.now()) return null
  const { exp: _, ...session } = data
  return session
}

export async function clearSession() {
  ;(await cookies()).delete(COOKIE)
}

export async function requireRole(role: Session['role']): Promise<Session> {
  const s = await getSession()
  if (!s) redirect('/login')
  if (s.role !== role) redirect(s.role === 'analyst' ? '/console' : '/')
  return s
}
