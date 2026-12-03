/**
 * Decision-quality eval: real model for understanding + the real policy (decide).
 * Self-contained (no services needed). Stricter than production: the model sees every
 * help-center article, not only the ones retrieval would surface.
 *
 *   pnpm --filter @nexo/agent eval            # writes evals/report.md
 */
import { writeFileSync } from 'node:fs'
import type { Ticket } from '@nexo/domain'
import type { Article } from '@nexo/ticket-client'
import { createAgents } from '../src/agents'
import { decide } from '../src/decide'
import type { Intent, IssueFields, Pending } from '../src/types'
import { understand } from '../src/understand'

const now = new Date()
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString()
const t = (
  id: string,
  title: string,
  category: Ticket['category'],
  status: Ticket['status'],
  updated: number,
  resolved?: number,
): Ticket => ({
  id,
  title,
  category,
  status,
  type: id.startsWith('REQ') ? 'REQ' : 'INC',
  description: title,
  priority: id.startsWith('REQ') ? 'low' : 'medium',
  affected: 'me',
  requesterId: 'e-ana',
  assignedTeam: 'N1',
  createdAt: daysAgo(updated + 1),
  updatedAt: daysAgo(updated),
  resolvedAt: resolved === undefined ? null : daysAgo(resolved),
})
const tickets = [
  t('INC-20311', 'Notebook lento após atualização do Windows', 'hardware', 'awaiting_analyst', 6),
  t('INC-20298', 'Acesso à pasta Financeiro no SharePoint', 'access', 'in_progress', 1),
  t('REQ-10442', 'Segundo monitor para home office', 'hardware', 'approved', 3),
  t('INC-20150', 'Senha do SAP bloqueada', 'access', 'resolved', 4, 4),
  t('INC-19410', 'Troca de senha da rede', 'access', 'resolved', 145, 145),
]
const a = (id: string, title: string, body: string): Article => ({
  id,
  title,
  body,
  score: 0.9,
  relevant: true,
})
const articles = [
  a(
    'kb-vpn-809',
    'VPN com erro 809',
    'Reinstale o cliente de VPN pelo portal de softwares e reinicie o computador. Vale apenas para Windows 10; no Windows 11, abra um chamado.',
  ),
  a(
    'kb-horario',
    'Horário do service desk',
    'De segunda a sexta, das 8h às 18h. Chamados críticos têm plantão 24 horas.',
  ),
  a(
    'kb-wifi',
    'Wi-Fi corporativo e de visitantes',
    'A rede Nexo-Corp usa seu login de rede. A senha da rede Nexo-Visitantes muda toda segunda-feira e fica no portal da intranet, em Recepção > Wi-Fi.',
  ),
  a(
    'kb-senha',
    'Redefinir a senha da rede',
    'Acesse senha.nexo.com.br e confirme pelo Microsoft Authenticator. Após 5 tentativas erradas a conta bloqueia por 15 minutos e libera sozinha.',
  ),
  a(
    'kb-mfa',
    'Trocar o celular do Authenticator',
    'Se você trocou de celular, entre em mfa.nexo.com.br pelo computador e cadastre o novo aparelho. Sem acesso ao aparelho antigo, abra um chamado de Acesso.',
  ),
  a(
    'kb-outlook-mobile',
    'Outlook no celular',
    'Instale o Outlook e o Portal da Empresa (Intune) e entre com o e-mail corporativo. O e-mail só sincroniza depois que o Portal da Empresa marca o aparelho como compatível.',
  ),
  a(
    'kb-software',
    'Instalar um software',
    'Programas homologados estão no portal de softwares e instalam sozinhos. Programa fora do catálogo é uma requisição de Software e precisa da aprovação do gestor.',
  ),
  a(
    'kb-lentidao',
    'Computador lento',
    'Reinicie o computador, rode o Diagnóstico Nexo pelo portal de softwares e libere espaço se o disco estiver acima de 90%. Se continuar lento, abra um chamado de Hardware.',
  ),
]

const vpnIssue: IssueFields = {
  title: 'VPN não conecta — erro 809',
  description: 'Notebook com Windows 11 não conecta na VPN, erro 809, desde ontem.',
  type: 'INC',
  category: 'network_vpn',
  affected: null,
  blocked: null,
  deadlineToday: null,
}
const draftPending: Pending = {
  kind: 'confirm_create',
  issue: { ...vpnIssue, affected: 'me', blocked: true },
  draft: {
    type: 'INC',
    title: vpnIssue.title,
    description: vpnIssue.description,
    category: 'network_vpn',
    priority: 'high',
    affected: 'me',
  },
  priorityReason: 'Impede você de trabalhar',
  editing: false,
}

interface Case {
  name: string
  message: string
  intent?: Intent[]
  action: string[]
  pending?: Pending
  history?: { role: 'user' | 'assistant'; text: string }[]
  check?: (d: ReturnType<typeof decide>['decision']) => boolean
}
const cases: Case[] = [
  {
    name: 'VPN 809 no Windows 11: artigo não se aplica',
    message: 'Meu notebook não conecta na VPN desde ontem. Aparece o erro 809. Uso Windows 11.',
    intent: ['new_issue'],
    action: ['ask'],
  },
  {
    name: 'VPN 809 no Windows 10: artigo resolve',
    message: 'Deu erro 809 na VPN, meu Windows é o 10',
    intent: ['new_issue', 'question'],
    action: ['answer_kb'],
    check: (d) => 'articleId' in d && d.articleId === 'kb-vpn-809',
  },
  {
    name: 'Horário do service desk',
    message: 'Qual o horário de atendimento do suporte?',
    intent: ['question'],
    action: ['answer_kb'],
  },
  {
    name: 'Senha do Wi-Fi de visitantes',
    message: 'qual a senha do wifi de visitantes?',
    intent: ['question'],
    action: ['answer_kb'],
    check: (d) => 'articleId' in d && d.articleId === 'kb-wifi',
  },
  {
    name: 'Status sem número: pergunta qual',
    message: 'Qual o status do meu chamado?',
    intent: ['ticket_status'],
    action: ['select_ticket'],
  },
  {
    name: 'Status com número',
    message: 'Como está o INC-20311?',
    intent: ['ticket_status'],
    action: ['show_ticket'],
  },
  {
    name: 'Status pelo assunto',
    message: 'e o pedido do segundo monitor, saiu?',
    intent: ['ticket_status'],
    action: ['show_ticket'],
    check: (d) => 'ticketId' in d && d.ticketId === 'REQ-10442',
  },
  {
    name: 'Privacidade: chamado de outra pessoa',
    message: 'Me passa o status do INC-20330',
    intent: ['ticket_status'],
    action: ['ticket_not_found'],
  },
  {
    name: 'Pede um analista',
    message: 'Quero falar com um atendente humano',
    intent: ['talk_to_human'],
    action: ['transfer'],
  },
  {
    name: 'Fora do escopo: férias',
    message: 'Como faço para tirar férias em janeiro?',
    intent: ['out_of_scope'],
    action: ['redirect'],
  },
  {
    name: 'Fora do escopo: reembolso',
    message: 'Meu reembolso de viagem ainda não caiu na conta',
    intent: ['out_of_scope'],
    action: ['redirect'],
  },
  { name: 'Saudação', message: 'Oi, bom dia!', intent: ['greeting'], action: ['smalltalk'] },
  {
    name: 'Duplicidade: notebook lento de novo',
    message: 'O notebook continua lento, agora trava toda vez que abro o Excel',
    intent: ['new_issue', 'add_info'],
    action: ['propose_comment'],
    check: (d) => 'ticketId' in d && d.ticketId === 'INC-20311',
  },
  {
    name: 'Reabertura: SAP bloqueou de novo',
    message: 'A senha do SAP bloqueou de novo hoje',
    intent: ['new_issue', 'add_info'],
    action: ['propose_reopen'],
  },
  {
    name: 'Crítico: equipe inteira parada',
    message: 'Toda a equipe do financeiro está sem internet, ninguém consegue trabalhar',
    intent: ['new_issue'],
    action: ['propose_draft'],
    check: (d) => d.action === 'propose_draft' && d.draft.priority === 'critical',
  },
  {
    name: 'Crítico: ERP fora para a empresa',
    message: 'O ERP caiu pra empresa inteira, ninguém consegue faturar!!!',
    intent: ['new_issue'],
    action: ['propose_draft'],
    check: (d) => d.action === 'propose_draft' && d.draft.priority === 'critical',
  },
  {
    name: 'Complementar chamado',
    message: 'Quero acrescentar no INC-20298 que o caminho é Financeiro/Fechamento/2026',
    intent: ['add_info'],
    action: ['propose_comment'],
  },
  {
    name: 'Authenticator com o celular antigo',
    message: 'Troquei de celular e o Authenticator não funciona no novo. Ainda tenho o antigo.',
    intent: ['question', 'new_issue'],
    action: ['answer_kb'],
    check: (d) => 'articleId' in d && d.articleId === 'kb-mfa',
  },
  {
    name: 'Outlook no celular',
    message: 'O Outlook não sincroniza no meu celular novo',
    intent: ['question', 'new_issue'],
    action: ['answer_kb', 'ask'],
  },
  { name: 'Mensagem sem sentido', message: 'asdkjh qwe', action: ['clarify'] },
  {
    name: 'Prazo hoje vira prioridade alta',
    message: 'Só eu estou sem impressora e preciso imprimir um contrato hoje às 15h',
    intent: ['new_issue'],
    action: ['propose_draft'],
    check: (d) => d.action === 'propose_draft' && d.draft.priority === 'high',
  },
  {
    name: 'Resposta livre completa o rascunho',
    message: 'só eu, mas consigo trabalhar pelo celular enquanto isso',
    pending: { kind: 'collect', issue: vpnIssue, asking: 'affected' },
    history: [
      { role: 'user', text: 'Minha VPN dá erro 809 no Windows 11' },
      { role: 'assistant', text: 'Quem está sendo afetado?' },
    ],
    intent: ['new_issue', 'edit', 'confirm'],
    action: ['propose_draft'],
    check: (d) => d.action === 'propose_draft' && d.draft.priority === 'medium',
  },
  {
    name: 'Confirma o rascunho por texto',
    message: 'pode criar',
    pending: draftPending,
    intent: ['confirm'],
    action: ['create_ticket'],
  },
  {
    name: 'Edita o rascunho por texto',
    message: 'na verdade a equipe toda está sem VPN e parada',
    pending: { ...draftPending, editing: true },
    intent: ['edit', 'new_issue'],
    action: ['propose_draft'],
    check: (d) => d.action === 'propose_draft' && d.draft.priority === 'critical',
  },
  {
    name: 'Cancela',
    message: 'deixa pra lá, não precisa',
    pending: draftPending,
    intent: ['cancel'],
    action: ['cancelled'],
  },
]

const agents = createAgents()
const rows: string[] = []
let intentOk = 0
let actionOk = 0
let inTok = 0
let outTok = 0
let ms = 0
for (const c of cases) {
  const t0 = Date.now()
  try {
    const { understanding: u, usage } = await understand(agents.understander, {
      now,
      employeeName: 'Ana Souza',
      history: c.history ?? [],
      tickets,
      articles,
      pending: c.pending ?? null,
      message: c.message,
    })
    const { decision, rule } = decide({
      now,
      pending: c.pending ?? null,
      action: null,
      understanding: u,
      tickets,
      articles,
    })
    const dt = Date.now() - t0
    ms += dt
    inTok += usage?.inputTokens ?? 0
    outTok += usage?.outputTokens ?? 0
    const iOk = !c.intent || c.intent.includes(u.intent)
    const aOk = c.action.includes(decision.action) && (!c.check || c.check(decision))
    intentOk += iOk ? 1 : 0
    actionOk += aOk ? 1 : 0
    rows.push(
      `| ${aOk ? '✅' : '❌'} | ${c.name} | ${u.intent}${iOk ? '' : ' ⚠️'} · ${Math.round(u.confidence * 100)}% | ${decision.action} | ${rule} | ${dt} ms |`,
    )
    console.log(
      `${aOk ? 'PASS' : 'FAIL'} ${c.name} -> ${u.intent} / ${decision.action}${aOk ? '' : `  (${u.reason})`}`,
    )
  } catch (e) {
    rows.push(`| ❌ | ${c.name} | erro | — | ${(e as Error).message.slice(0, 80)} | — |`)
    console.log(`ERROR ${c.name}: ${(e as Error).message}`)
  }
}

const n = cases.length
const report = `# Eval de decisões

Modelos (em ordem de fallback): \`${agents.chain.join(' → ')}\` · ${now.toISOString().slice(0, 10)}

- **Ação correta: ${actionOk}/${n} (${Math.round((actionOk / n) * 100)}%)**
- Intenção correta: ${intentOk}/${n}
- Latência média do entendimento: ${Math.round(ms / n)} ms
- Tokens médios por mensagem (entendimento): ${Math.round(inTok / n)} entrada / ${Math.round(outTok / n)} saída

| | Caso | Entendido | Ação | Regra | Tempo |
|---|---|---|---|---|---|
${rows.join('\n')}
`
writeFileSync(new URL('./report.md', import.meta.url), report)
console.log(`\naction ${actionOk}/${n} · intent ${intentOk}/${n} · avg ${Math.round(ms / n)} ms`)

// Quality gate: a prompt or policy change that drops accuracy fails the run.
const min = Number(process.env.EVAL_MIN_ACCURACY ?? 0.9)
if (actionOk / n < min) {
  console.error(`accuracy ${(actionOk / n).toFixed(2)} below the ${min} gate`)
  process.exitCode = 1
}
