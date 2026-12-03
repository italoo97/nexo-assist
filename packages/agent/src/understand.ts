import type { Ticket } from '@nexo/domain'
import type { Article } from '@nexo/ticket-client'
import type { NexoAgents } from './agents'
import { withFallback } from './fallback'
import { ticketLine } from './format'
import { type Pending, Understanding } from './types'

export const UNDERSTAND_INSTRUCTIONS = `Você é o módulo de entendimento do Nexo Assist, o assistente do service desk de TI da Nexo.
Sua única tarefa é ENTENDER a última mensagem do funcionário e preencher o JSON pedido. Você não decide ações nem escreve respostas.

Intenções:
- question: quer saber como fazer algo ou uma informação (horário, senha do Wi-Fi, como instalar algo).
- ticket_status: pergunta sobre um chamado existente.
- add_info: quer acrescentar informação a um chamado existente.
- new_issue: relata um problema (algo parou ou não funciona) ou pede acesso, equipamento ou software.
- confirm / cancel: aceita ou desiste do que o assistente acabou de propor.
- edit: quer mudar o rascunho de chamado em andamento.
- talk_to_human: pede um analista, um atendente ou uma pessoa.
- out_of_scope: assunto que não é de TI (RH, férias, salário, reembolso, financeiro, limpeza, manutenção predial).
- greeting: cumprimento, agradecimento, conversa sem pedido.
- unclear: não dá para saber o que a pessoa quer.

Regras:
- ticketId: use SOMENTE ids da lista "Chamados do funcionário". Se ele citar um número que não está na lista, copie o número mesmo assim. Em new_issue, preencha se um chamado da lista trata do MESMO problema (duplicidade).
- kbArticleId: preencha apenas se um artigo candidato resolve o caso NA SITUAÇÃO do funcionário. Leia as condições do artigo (ex.: "vale só para Windows 10"). Se o funcionário já tentou o que o artigo diz, use null.
- issue: em new_issue ou edit, preencha todos os campos com o que foi dito em toda a conversa e no rascunho atual. Não invente: affected, blocked e deadlineToday ficam null se não foram ditos. Reunião, entrega ou prazo hoje = deadlineToday true.
- confidence: abaixo de 0.6 quando a mensagem é ambígua, contraditória ou você está chutando.
- reason e caseSummary em português, curtos e factuais.`

export interface UnderstandContext {
  now: Date
  employeeName: string
  history: { role: 'user' | 'assistant'; text: string }[]
  tickets: Ticket[]
  articles: Article[]
  pending: Pending | null
  message: string
}

export function buildUnderstandPrompt(c: UnderstandContext): string {
  const tickets = c.tickets.length
    ? c.tickets.map((t) => `- ${ticketLine(t, c.now)}`).join('\n')
    : '(nenhum)'
  const articles = c.articles.length
    ? c.articles.map((a) => `- ${a.id} | ${a.title}: ${a.body}`).join('\n')
    : '(nenhum)'
  const history =
    c.history
      .map((m) => `${m.role === 'user' ? 'Funcionário' : 'Assistente'}: ${m.text}`)
      .join('\n') || '(início da conversa)'
  return `Agora: ${c.now.toISOString()} (horário de Brasília = UTC-3). Funcionário: ${c.employeeName}.

Chamados do funcionário:
${tickets}

Artigos candidatos da central de ajuda:
${articles}

Estado da conversa: ${c.pending ? JSON.stringify(c.pending) : 'nenhum fluxo em andamento'}

Conversa recente:
${history}

Última mensagem do funcionário:
"""${c.message}"""`
}

export async function understand(
  agents: NexoAgents,
  c: UnderstandContext,
  onFail?: (model: string, error: unknown) => void,
) {
  const prompt = buildUnderstandPrompt(c)
  const { value, model } = await withFallback(
    agents.chain,
    async (m, abortSignal) => {
      const result = await agents.agentFor('understand', m).generate(prompt, {
        // 'auto': native JSON mode when the model supports it, prompt injection otherwise.
        structuredOutput: { schema: Understanding, jsonPromptInjection: 'auto' },
        abortSignal,
      })
      // Mastra resolves (empty) instead of rejecting when aborted: surface it as the timeout it is.
      if (abortSignal.aborted) throw abortSignal.reason
      // Parsed inside the attempt: a model that returns invalid JSON falls through to the next.
      return { understanding: Understanding.parse(result.object), usage: result.usage }
    },
    { timeoutMs: 20_000, ...(onFail ? { onFail } : {}) },
  )
  return { ...value, modelId: model }
}
