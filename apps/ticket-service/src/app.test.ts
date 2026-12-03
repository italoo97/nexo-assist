import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app'
import { openDb } from './db/client'
import type { Embed, Embeddings } from './embeddings'
import { reembedIfModelChanged, seedIfEmpty } from './seed'

// Deterministic bag-of-words embedding: keeps tests offline and fast.
const fakeEmbed: Embed = async (text) => {
  const v = new Array<number>(384).fill(0)
  for (const w of text.toLowerCase().match(/\p{L}+|\d+/gu) ?? []) {
    let h = 0
    for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 384
    v[h] = (v[h] ?? 0) + 1
  }
  const norm = Math.hypot(...v) || 1
  return v.map((x) => x / norm)
}

const embeddings: Embeddings = { model: 'fake-bow', minScore: 0.3, embed: fakeEmbed }
const TOKEN = 'test-token'
let app: ReturnType<typeof createApp>

const call = (path: string, actor: string | null, init: RequestInit = {}) =>
  app.request(path, {
    ...init,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      'content-type': 'application/json',
      ...(actor ? { 'x-actor-id': actor } : {}),
      ...init.headers,
    },
  })

const draft = {
  type: 'INC',
  title: 'VPN não conecta — erro 809',
  description: 'Notebook com Windows 11 não conecta na VPN, erro 809.',
  category: 'network_vpn',
  priority: 'high',
  affected: 'me',
}

beforeAll(async () => {
  const db = await openDb({ dataDir: undefined })
  await seedIfEmpty(db, embeddings)
  app = createApp({ db, embeddings, serviceToken: TOKEN })
})

describe('ticket-service', () => {
  it('rejects calls without the service token', async () => {
    expect((await app.request('/tickets', { headers: { 'x-actor-id': 'e-ana' } })).status).toBe(401)
  })

  it('lists only the actor own tickets', async () => {
    const list = (await (await call('/tickets', 'e-ana')).json()) as { requesterId: string }[]
    expect(list.length).toBe(5)
    expect(list.every((t) => t.requesterId === 'e-ana')).toBe(true)
  })

  it('hides other employees tickets with 404, but lets analysts read them', async () => {
    expect((await call('/tickets/INC-20330', 'e-ana')).status).toBe(404)
    expect((await call('/tickets?requester=e-diego', 'e-ana')).status).toBe(404)
    expect((await call('/tickets/INC-20330', 'a-rafael')).status).toBe(200)
  })

  it('creates a ticket once per idempotency key', async () => {
    const init = {
      method: 'POST',
      body: JSON.stringify(draft),
      headers: { 'idempotency-key': 'k1' },
    }
    const first = await call('/tickets', 'e-ana', init)
    const retry = await call('/tickets', 'e-ana', init)
    expect(first.status).toBe(201)
    expect(retry.status).toBe(200)
    expect(((await retry.json()) as { id: string }).id).toBe(
      ((await first.json()) as { id: string }).id,
    )
  })

  it('reopens only within 7 days and refuses comments on closed tickets', async () => {
    const reopen = (id: string) =>
      call(`/tickets/${id}/reopen`, 'e-ana', {
        method: 'POST',
        body: JSON.stringify({ reason: 'Voltou a acontecer' }),
      })
    expect(
      (
        await call('/tickets/INC-19410/comments', 'e-ana', {
          method: 'POST',
          body: JSON.stringify({ body: 'mais info' }),
        })
      ).status,
    ).toBe(409)
    expect((await reopen('INC-19410')).status).toBe(409)
    expect((await reopen('INC-20150')).status).toBe(200)
  })

  it('finds the VPN article first', async () => {
    const hits = (await (await call('/kb/search?q=erro 809 na VPN', 'e-ana')).json()) as {
      id: string
    }[]
    expect(hits[0]?.id).toBe('kb-vpn-809')
  })

  it('re-embeds the help center once when the embedding model changes', async () => {
    const db = await openDb({ dataDir: undefined })
    await seedIfEmpty(db, embeddings)
    const other = { ...embeddings, model: 'other-model' }
    expect(await reembedIfModelChanged(db, other)).toBe(9)
    expect(await reembedIfModelChanged(db, other)).toBe(0)
  })

  it('simulates legacy outages that end on their own', async () => {
    const db = await openDb({ dataDir: undefined })
    const flaky = createApp({
      db,
      embeddings,
      serviceToken: TOKEN,
      failureRate: 0.5,
      outageMs: 50,
    })
    const random = vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValue(0.99)
    expect((await flaky.request('/tickets')).status).toBe(503) // outage starts
    expect((await flaky.request('/tickets')).status).toBe(503) // retries inside it don't extend it
    await new Promise((r) => setTimeout(r, 60))
    expect((await flaky.request('/tickets')).status).toBe(401) // back up (no token in this call)
    random.mockRestore()
  })
})
