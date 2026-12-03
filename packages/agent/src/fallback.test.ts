import { beforeEach, describe, expect, it } from 'vitest'
import { NoFallback, resetCircuits, withFallback } from './fallback'

const err = (statusCode?: number) =>
  Object.assign(new Error(`status ${statusCode}`), { statusCode })

describe('withFallback', () => {
  beforeEach(resetCircuits)

  it('moves to the next model on error and reports which one answered', async () => {
    const failed: string[] = []
    const r = await withFallback(
      ['a', 'b'],
      async (m) => {
        if (m === 'a') throw err(503)
        return 'ok'
      },
      { timeoutMs: 1000, onFail: (m) => failed.push(m) },
    )
    expect(r).toEqual({ value: 'ok', model: 'b' })
    expect(failed).toEqual(['a'])
  })

  it('gives up on a model that does not answer in time', async () => {
    const r = await withFallback(
      ['slow', 'fast'],
      (m, signal) =>
        m === 'slow'
          ? new Promise((_, reject) =>
              signal.addEventListener('abort', () => reject(signal.reason)),
            )
          : Promise.resolve('fast answer'),
      { timeoutMs: 20 },
    )
    expect(r.model).toBe('fast')
  })

  it('skips a model whose circuit is open, and retries it after the cooldown', async () => {
    let t = 0
    const calls: string[] = []
    const run = async (m: string) => {
      calls.push(m)
      if (m === 'a' && t === 0) throw err(429)
      return m
    }
    await withFallback(['a', 'b'], run, { timeoutMs: 1000, now: () => t })
    calls.length = 0
    await withFallback(['a', 'b'], run, { timeoutMs: 1000, now: () => t })
    expect(calls).toEqual(['b']) // 'a' hit its limit: skipped
    t = 5 * 60_000 + 1
    calls.length = 0
    expect((await withFallback(['a', 'b'], run, { timeoutMs: 1000, now: () => t })).model).toBe('a')
  })

  it('still tries every model when all circuits are open', async () => {
    const failing = async () => {
      throw err(503)
    }
    await expect(withFallback(['a', 'b'], failing, { timeoutMs: 1000 })).rejects.toThrow(
      'status 503',
    )
    const calls: string[] = []
    await withFallback(
      ['a', 'b'],
      async (m) => {
        calls.push(m)
        return m
      },
      { timeoutMs: 1000 },
    )
    expect(calls).toEqual(['a'])
  })

  it('stops the chain on NoFallback', async () => {
    const calls: string[] = []
    await expect(
      withFallback(
        ['a', 'b'],
        async (m) => {
          calls.push(m)
          throw new NoFallback(err(500))
        },
        { timeoutMs: 1000 },
      ),
    ).rejects.toThrow('status 500')
    expect(calls).toEqual(['a'])
  })
})
