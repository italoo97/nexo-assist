import { runTurn, type TurnEvent, type UserAction } from '@nexo/agent'
import { z } from 'zod'
import {
  activeConversation,
  addMessage,
  listMessages,
  MESSAGE_LIMIT,
  startConversation,
  updateConversation,
} from '@/server/conversations'
import { agents, allow, clientIp, ticketClient, withLock } from '@/server/services'
import { getSession } from '@/server/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({
  text: z.string().trim().min(1).max(2000),
  action: z
    .custom<UserAction>(
      (v) => v === undefined || (typeof v === 'object' && v !== null && 'kind' in v),
    )
    .optional(),
})

export type ChatStreamEvent = TurnEvent | { type: 'queued' } | { type: 'error'; message: string }

const sse = (e: ChatStreamEvent) => `data: ${JSON.stringify(e)}\n\n`

export async function POST(req: Request) {
  const session = await getSession()
  if (session?.role !== 'employee')
    return Response.json({ error: 'Não autenticado' }, { status: 401 })
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'Mensagem inválida' }, { status: 400 })
  const { text, action } = parsed.data

  // Public demo: cap model spend per person, per IP and per day (DAILY_TURN_LIMIT).
  const daily = Number(process.env.DAILY_TURN_LIMIT ?? 1000)
  if (
    !allow(`turns:${session.id}`, 20, 10 * 60_000) ||
    !allow(`ip:${clientIp(req)}`, 40, 10 * 60_000)
  ) {
    return Response.json(
      { error: 'Muitas mensagens em pouco tempo. Aguarde alguns minutos.' },
      { status: 429 },
    )
  }
  if (!allow('turns:global', daily, 24 * 3_600_000)) {
    return Response.json(
      { error: 'O limite diário da demonstração foi atingido. Volte amanhã.' },
      { status: 429 },
    )
  }

  const conv = (await activeConversation(session.id)) ?? (await startConversation(session))
  if (conv.employeeMessages >= MESSAGE_LIMIT) {
    return Response.json(
      { error: `Limite de ${MESSAGE_LIMIT} mensagens nesta sessão` },
      { status: 429 },
    )
  }

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      const send = (e: ChatStreamEvent) => controller.enqueue(encoder.encode(sse(e)))
      withLock(conv.id, async () => {
        const history = await listMessages(conv.id)
        await addMessage({
          conversationId: conv.id,
          role: 'employee',
          authorName: session.name,
          text,
        })

        // Anexo A: while an analyst owns the conversation the agent stays silent.
        const fresh = (await activeConversation(session.id)) ?? conv
        if (fresh.mode !== 'agent') return send({ type: 'queued' })

        for await (const event of runTurn(
          {
            conversationId: conv.id,
            employee: { id: session.id, name: session.name },
            message: text,
            action: action ?? null,
            pending: fresh.pending ?? null,
            history: history
              .filter((m) => m.role === 'employee' || m.role === 'agent' || m.role === 'analyst')
              .slice(-8)
              .map((m) => ({ role: m.role === 'employee' ? 'user' : 'assistant', text: m.text })),
          },
          { agents: agents(), makeClient: ({ onRetry }) => ticketClient(onRetry) },
        )) {
          if (event.type === 'done') {
            const r = event.result
            await addMessage({
              conversationId: conv.id,
              role: 'agent',
              authorName: 'Nexo Assist',
              text: r.reply,
              cards: r.cards,
              quickReplies: r.quickReplies,
              trace: r.trace,
            })
            await updateConversation(conv.id, {
              pending: r.pending,
              ...(r.handoff
                ? {
                    mode: 'waiting_analyst',
                    handoff: {
                      ...r.handoff,
                      confidence: r.trace.understood.confidence,
                      at: new Date().toISOString(),
                    },
                  }
                : {}),
            })
            if (r.handoff) {
              const time = new Date().toLocaleTimeString('pt-BR', {
                timeZone: 'America/Sao_Paulo',
                hour: '2-digit',
                minute: '2-digit',
              })
              await addMessage({
                conversationId: conv.id,
                role: 'system',
                text: `Transferida para Suporte ${r.handoff.team} · ${time}`,
              })
            }
          }
          send(event)
        }
      })
        .catch((e: unknown) => {
          console.error('[chat] turn failed', e)
          send({
            type: 'error',
            message: 'Não consegui responder agora. Tente de novo em instantes.',
          })
        })
        .finally(() => controller.close())
    },
  })

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}
