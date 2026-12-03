import type { Ticket } from '@nexo/domain'
import { describe, expect, it } from 'vitest'
import { decide } from './decide'
import type { DecideInput, IssueFields, Pending, Understanding, UserAction } from './types'

const now = new Date('2026-12-02T13:00:00Z') // Wed 10:00 in Brasília
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString()
const ticket = (t: Partial<Ticket> & Pick<Ticket, 'id' | 'status'>): Ticket => ({
  type: 'INC',
  title: 'Título',
  description: 'Descrição do chamado',
  category: 'hardware',
  priority: 'medium',
  affected: 'me',
  requesterId: 'e-ana',
  assignedTeam: 'N1',
  createdAt: daysAgo(7),
  updatedAt: daysAgo(1),
  resolvedAt: null,
  ...t,
})

// Ana's tickets, as in the prototype
const tickets: Ticket[] = [
  ticket({ id: 'INC-20311', status: 'awaiting_analyst', updatedAt: daysAgo(6) }), // overdue
  ticket({ id: 'INC-20298', status: 'in_progress', category: 'access' }),
  ticket({ id: 'REQ-10442', type: 'REQ', status: 'approved', priority: 'low' }),
  ticket({ id: 'INC-20150', status: 'resolved', resolvedAt: daysAgo(4) }),
  ticket({ id: 'INC-19410', status: 'resolved', resolvedAt: daysAgo(145) }),
]

const u = (x: Partial<Understanding>): Understanding => ({
  intent: 'unclear',
  confidence: 0.95,
  reason: 'teste',
  ticketId: null,
  kbArticleId: null,
  infoText: null,
  issue: null,
  caseSummary: 'Resumo do caso',
  ...x,
})
const vpn: IssueFields = {
  title: 'VPN não conecta — erro 809',
  description: 'Notebook com Windows 11 não conecta na VPN, erro 809.',
  type: 'INC',
  category: 'network_vpn',
  affected: null,
  blocked: null,
  deadlineToday: null,
}
const button = u({ intent: 'unclear', confidence: 1 })

const run = (
  understanding: Understanding,
  pending: Pending | null = null,
  action: UserAction | null = null,
) =>
  decide({
    now,
    pending,
    action,
    understanding,
    tickets,
    articles: [{ id: 'kb-vpn-809', title: 'VPN 809', body: '...', score: 0.9, relevant: true }],
  } satisfies DecideInput)

describe('opening a ticket (Tela 2)', () => {
  it('asks who is affected, then urgency, then shows a draft and creates only after confirmation', () => {
    const s1 = run(u({ intent: 'new_issue', issue: vpn }))
    expect(s1.decision).toEqual({ action: 'ask', field: 'affected' })
    expect(s1.quickReplies.map((q) => q.label)).toEqual([
      'Só eu',
      'Minha equipe',
      'Toda a empresa',
      'Não sei',
    ])

    const s2 = run(button, s1.pending, { kind: 'answer_affected', value: 'me' })
    expect(s2.decision).toEqual({ action: 'ask', field: 'urgency' })

    const s3 = run(button, s2.pending, { kind: 'answer_urgency', value: 'deadline' })
    expect(s3.decision.action).toBe('propose_draft')
    if (s3.decision.action !== 'propose_draft') return
    expect(s3.decision.draft.priority).toBe('high')
    expect(s3.decision.dueAt).toBe('2026-12-02T17:00:00.000Z') // 4 business hours: 14:00 BRT

    const s4 = run(button, s3.pending, { kind: 'confirm' })
    expect(s4.decision).toEqual({
      action: 'create_ticket',
      draft: s3.decision.draft,
      handoff: false,
    })
    expect(s4.pending).toBeNull()
  })

  it('takes urgency from free text and skips the question', () => {
    const s1 = run(
      u({ intent: 'new_issue', issue: { ...vpn, affected: 'me', deadlineToday: true } }),
    )
    expect(s1.decision.action).toBe('propose_draft')
  })

  it('suggests the help-center article first when it applies', () => {
    const s = run(u({ intent: 'new_issue', issue: vpn, kbArticleId: 'kb-vpn-809' }))
    expect(s.decision).toEqual({ action: 'answer_kb', articleId: 'kb-vpn-809' })
    const next = run(button, s.pending, { kind: 'kb_not_solved' })
    expect(next.decision).toEqual({ action: 'ask', field: 'affected' })
  })

  it('makes a team-wide outage critical and hands it to an analyst once created', () => {
    const s1 = run(u({ intent: 'new_issue', issue: { ...vpn, affected: 'team', blocked: true } }))
    if (s1.decision.action !== 'propose_draft') throw new Error(s1.decision.action)
    expect(s1.decision.draft.priority).toBe('critical')
    const s2 = run(button, s1.pending, { kind: 'confirm' })
    expect(s2.decision).toMatchObject({ action: 'create_ticket', handoff: true })
  })

  it('edits the draft from free text and recomputes the priority', () => {
    const s1 = run(
      u({
        intent: 'new_issue',
        issue: { ...vpn, affected: 'me', blocked: false, deadlineToday: false },
      }),
    )
    const s2 = run(button, s1.pending, { kind: 'edit' })
    expect(s2.decision).toEqual({ action: 'ask', field: 'edit' })
    const s3 = run(
      u({ intent: 'edit', issue: { ...vpn, affected: null, blocked: true } }),
      s2.pending,
    )
    expect(s3.decision).toMatchObject({ action: 'propose_draft', draft: { priority: 'high' } })
  })
})

describe('no duplicates (Anexo A)', () => {
  it('offers to update the open ticket instead of opening a new one', () => {
    const s = run(
      u({ intent: 'new_issue', issue: { ...vpn, category: 'hardware' }, ticketId: 'INC-20311' }),
    )
    expect(s.decision).toMatchObject({
      action: 'propose_comment',
      ticketId: 'INC-20311',
      duplicate: true,
    })
    expect(run(button, s.pending, { kind: 'confirm' }).decision).toMatchObject({
      action: 'add_comment',
      ticketId: 'INC-20311',
    })
  })

  it('reopens a ticket resolved 4 days ago, but not one resolved months ago', () => {
    expect(run(u({ intent: 'new_issue', issue: vpn, ticketId: 'INC-20150' })).decision.action).toBe(
      'propose_reopen',
    )
    expect(
      run(u({ intent: 'add_info', ticketId: 'INC-19410', infoText: 'voltou' })).decision.action,
    ).toBe('ticket_closed')
  })
})

describe('checking a ticket (Tela 3)', () => {
  it('asks which ticket, shows it as overdue, offers an analyst and transfers to N2', () => {
    const s1 = run(u({ intent: 'ticket_status' }))
    expect(s1.decision).toEqual({
      action: 'select_ticket',
      ticketIds: ['INC-20311', 'INC-20298', 'REQ-10442'],
    })

    const s2 = run(button, s1.pending, { kind: 'select_ticket', ticketId: 'INC-20311' })
    expect(s2.decision).toMatchObject({ action: 'show_ticket', overdue: true })
    expect(s2.quickReplies.map((q) => q.label)).toEqual([
      'Falar com um analista',
      'Adicionar informação',
      'Não, obrigado',
    ])

    const s3 = run(button, s2.pending, { kind: 'confirm' })
    expect(s3.decision).toMatchObject({
      action: 'transfer',
      team: 'N2',
      ticketId: 'INC-20311',
      reason: 'overdue',
    })
  })

  it('never shows a ticket that belongs to someone else', () => {
    expect(run(u({ intent: 'ticket_status', ticketId: 'INC-20330' })).decision).toEqual({
      action: 'ticket_not_found',
      ticketId: 'INC-20330',
    })
  })
})

describe('transfer and scope', () => {
  it('transfers when the employee asks, even mid-flow', () => {
    const s1 = run(u({ intent: 'new_issue', issue: vpn }))
    expect(run(u({ intent: 'talk_to_human' }), s1.pending).decision).toMatchObject({
      action: 'transfer',
      reason: 'user_request',
      team: 'N1',
    })
  })

  it('asks to rephrase once when not confident, then transfers', () => {
    const s1 = run(u({ intent: 'new_issue', issue: vpn, confidence: 0.41 }))
    expect(s1.decision).toEqual({ action: 'clarify' })
    expect(run(u({ intent: 'unclear', confidence: 0.3 }), s1.pending).decision).toMatchObject({
      action: 'transfer',
      reason: 'low_confidence',
    })
  })

  it('handles a clear message normally after the rephrase request', () => {
    const s1 = run(u({ intent: 'unclear', confidence: 0.3 }))
    expect(run(u({ intent: 'ticket_status' }), s1.pending).decision.action).toBe('select_ticket')
  })

  it('redirects non-IT subjects', () => {
    expect(run(u({ intent: 'out_of_scope' })).decision).toEqual({ action: 'redirect' })
  })
})
