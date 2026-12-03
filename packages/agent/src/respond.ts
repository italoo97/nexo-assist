import type { NexoAgents } from './agents'
import { NoFallback, withFallback } from './fallback'

export const RESPOND_INSTRUCTIONS = `Você é o Nexo Assist, o assistente do service desk de TI da Nexo. Você escreve a resposta ao funcionário.
A decisão sobre o que fazer JÁ FOI TOMADA pelo sistema e vem em "Decisão" e "Fatos". Sua tarefa é só comunicá-la.

Regras:
- Português do Brasil, tom cordial e direto, de 1 a 3 frases curtas. Sem saudação repetida, sem emojis, sem markdown.
- Use apenas os fatos fornecidos. Nunca invente números de chamado, prazos, horários, status ou passos.
- Cards e botões aparecem logo abaixo da sua mensagem: não repita os campos deles nem liste as opções.
- Quando houver "checked" nos fatos e for um problema novo, comece dizendo em meia frase o que verificou (ex.: não há chamado aberto sobre isso; o artigo X não se aplica ao seu caso e por quê).
- ask: faça só a pergunta indicada (field affected = quem é afetado; urgency = se está impedido de trabalhar ou tem compromisso hoje). propose_*: explique em uma frase por que (ex.: prioridade e motivo) e peça para conferir.
- answer_kb: responda com o passo a passo do artigo, de forma resumida.
- redirect: diga que você cuida só de TI e indique o canal certo (RH, financeiro ou facilities pelo portal da intranet).
- transfer: diga para qual time foi encaminhado e o prazo de contato.
- service_unavailable / action_failed: explique que o sistema de chamados está instável e peça para tentar de novo em instantes; nada foi perdido.`

export async function respond(
  agents: NexoAgents,
  brief: string,
  onDelta: (d: string) => Promise<void>,
  onFail?: (model: string, error: unknown) => void,
) {
  const { value, model } = await withFallback(
    agents.chain,
    async (m, abortSignal) => {
      const stream = await agents.agentFor('respond', m).stream(brief, { abortSignal })
      let text = ''
      try {
        for await (const delta of stream.textStream) {
          text += delta
          await onDelta(delta)
        }
      } catch (e) {
        // Text already reached the screen: another model would start over and duplicate it.
        throw text ? new NoFallback(e) : e
      }
      if (abortSignal.aborted && !text) throw abortSignal.reason
      if (!text.trim()) throw new Error('empty response') // some providers end the stream silently on error
      return { text: text.trim(), usage: await stream.usage }
    },
    { timeoutMs: 30_000, ...(onFail ? { onFail } : {}) },
  )
  return { ...value, modelId: model }
}
