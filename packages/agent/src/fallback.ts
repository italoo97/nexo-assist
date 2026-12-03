/**
 * Model fallback with a per-model timeout and a circuit breaker.
 *
 * Mastra's built-in fallback has no per-model deadline (a provider that never answers
 * holds the turn for undici's 300 s header timeout) and does not say which model failed,
 * so a provider that just hit its daily cap would be retried on every message.
 */

const openUntil = new Map<string, number>()

/** How long a failed model is skipped. */
export function cooldownMs(error: unknown): number {
  const status = (error as { statusCode?: number })?.statusCode
  if (status === 401 || status === 403) return 60 * 60_000 // bad key: no point retrying soon
  if (status === 429) return 5 * 60_000 // rate or daily limit
  return 60_000 // 5xx, timeouts, network
}

/** Thrown to stop the chain: e.g. a stream already sent text, so another model would duplicate it. */
export class NoFallback extends Error {
  constructor(override readonly cause: unknown) {
    super((cause as Error)?.message ?? String(cause))
  }
}

export interface FallbackOptions {
  timeoutMs: number
  onFail?: (model: string, error: unknown) => void
  now?: () => number
}

export async function withFallback<T>(
  chain: string[],
  run: (model: string, signal: AbortSignal) => Promise<T>,
  { timeoutMs, onFail, now = Date.now }: FallbackOptions,
): Promise<{ value: T; model: string }> {
  const healthy = chain.filter((m) => (openUntil.get(m) ?? 0) <= now())
  // Every circuit open: try them all anyway rather than fail without asking.
  const order = healthy.length > 0 ? healthy : chain
  let last: unknown
  for (const model of order) {
    try {
      const value = await run(model, AbortSignal.timeout(timeoutMs))
      openUntil.delete(model)
      return { value, model }
    } catch (e) {
      if (e instanceof NoFallback) throw e.cause
      last = e
      openUntil.set(model, now() + cooldownMs(e))
      onFail?.(model, e)
    }
  }
  throw last
}

/** Test helper. */
export const resetCircuits = () => openUntil.clear()
