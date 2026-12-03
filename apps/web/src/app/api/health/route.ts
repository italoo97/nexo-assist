export const dynamic = 'force-dynamic'

/** Liveness for the host's health check: no database or third parties, so it can't hang a deploy. */
export function GET() {
  return Response.json({ ok: true })
}
