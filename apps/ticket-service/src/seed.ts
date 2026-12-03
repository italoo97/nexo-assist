import { eq } from 'drizzle-orm'
import type { Db } from './db/client'
import { articles, employees, tickets, ticketUpdates } from './db/schema'
import type { Embeddings } from './embeddings'

type NewTicket = typeof tickets.$inferInsert

const EMPLOYEES: (typeof employees.$inferInsert)[] = [
  {
    id: 'e-ana',
    name: 'Ana Souza',
    email: 'ana.souza@nexo.com.br',
    department: 'Financeiro',
    role: 'employee',
    team: null,
  },
  {
    id: 'e-carla',
    name: 'Carla Mendes',
    email: 'carla.mendes@nexo.com.br',
    department: 'Compras',
    role: 'employee',
    team: null,
  },
  {
    id: 'e-bruno',
    name: 'Bruno Tavares',
    email: 'bruno.tavares@nexo.com.br',
    department: 'Comercial',
    role: 'employee',
    team: null,
  },
  {
    id: 'e-diego',
    name: 'Diego Ramos',
    email: 'diego.ramos@nexo.com.br',
    department: 'Logística',
    role: 'employee',
    team: null,
  },
  {
    id: 'e-elisa',
    name: 'Elisa Prado',
    email: 'elisa.prado@nexo.com.br',
    department: 'Marketing',
    role: 'employee',
    team: null,
  },
  {
    id: 'a-rafael',
    name: 'Rafael Lima',
    email: 'rafael.lima@nexo.com.br',
    department: 'TI',
    role: 'analyst',
    team: 'N2',
  },
  {
    id: 'a-juliana',
    name: 'Juliana Costa',
    email: 'juliana.costa@nexo.com.br',
    department: 'TI',
    role: 'analyst',
    team: 'N1',
  },
]

const ARTICLES = [
  [
    'kb-vpn-809',
    'VPN com erro 809',
    'Reinstale o cliente de VPN pelo portal de softwares e reinicie o computador. Vale apenas para Windows 10; no Windows 11, abra um chamado.',
  ],
  [
    'kb-horario',
    'Horário do service desk',
    'De segunda a sexta, das 8h às 18h. Chamados críticos têm plantão 24 horas.',
  ],
  [
    'kb-wifi',
    'Wi-Fi corporativo e de visitantes',
    'A rede Nexo-Corp usa seu login de rede. A senha da rede Nexo-Visitantes muda toda segunda-feira e fica no portal da intranet, em Recepção > Wi-Fi.',
  ],
  [
    'kb-senha',
    'Redefinir a senha da rede',
    'Acesse senha.nexo.com.br e confirme pelo Microsoft Authenticator. Após 5 tentativas erradas a conta bloqueia por 15 minutos e libera sozinha.',
  ],
  [
    'kb-mfa',
    'Trocar o celular do Authenticator',
    'Se você trocou de celular, entre em mfa.nexo.com.br pelo computador e cadastre o novo aparelho. Sem acesso ao aparelho antigo, abra um chamado de Acesso.',
  ],
  [
    'kb-outlook-mobile',
    'Outlook no celular',
    'Instale o Outlook e o Portal da Empresa (Intune) e entre com o e-mail corporativo. O e-mail só sincroniza depois que o Portal da Empresa marca o aparelho como compatível.',
  ],
  [
    'kb-impressora',
    'Adicionar uma impressora',
    'No Windows, abra Configurações > Impressoras e adicione a fila \\\\print.nexo\\Nexo-Print. A impressão sai em qualquer impressora do andar ao aproximar o crachá.',
  ],
  [
    'kb-software',
    'Instalar um software',
    'Programas homologados estão no portal de softwares e instalam sozinhos. Programa fora do catálogo é uma requisição de Software e precisa da aprovação do gestor.',
  ],
  [
    'kb-lentidao',
    'Computador lento',
    'Reinicie o computador, rode o Diagnóstico Nexo pelo portal de softwares e libere espaço se o disco estiver acima de 90%. Se continuar lento, abra um chamado de Hardware.',
  ],
] as const

const daysAgo = (now: Date, d: number) => new Date(now.getTime() - d * 86_400_000)

/** Dates are relative to `now`, so "overdue" and "resolved 4 days ago" stay true on any day. */
function sampleTickets(now: Date): NewTicket[] {
  const t = (
    x: Omit<NewTicket, 'createdAt' | 'updatedAt'> & {
      created: number
      updated: number
      resolved?: number
    },
  ): NewTicket => {
    const { created, updated, resolved, ...rest } = x
    return {
      ...rest,
      createdAt: daysAgo(now, created),
      updatedAt: daysAgo(now, updated),
      resolvedAt: resolved === undefined ? null : daysAgo(now, resolved),
    }
  }
  return [
    // Ana: one overdue, one in progress, one approved request, two resolved (one still reopenable)
    t({
      id: 'INC-20311',
      type: 'INC',
      title: 'Notebook lento após atualização do Windows',
      description:
        'Lentidão geral desde a atualização do Windows. Reiniciar e rodar o diagnóstico da central não resolveu.',
      category: 'hardware',
      priority: 'medium',
      affected: 'me',
      status: 'awaiting_analyst',
      requesterId: 'e-ana',
      assignedTeam: 'N1',
      created: 7,
      updated: 6,
    }),
    t({
      id: 'INC-20298',
      type: 'INC',
      title: 'Acesso à pasta Financeiro no SharePoint',
      description:
        'Sem permissão para abrir a pasta Financeiro/Fechamento no SharePoint desde a troca de equipe.',
      category: 'access',
      priority: 'medium',
      affected: 'me',
      status: 'in_progress',
      requesterId: 'e-ana',
      assignedTeam: 'N1',
      created: 9,
      updated: 1,
    }),
    t({
      id: 'REQ-10442',
      type: 'REQ',
      title: 'Segundo monitor para home office',
      description: 'Solicito um segundo monitor para o home office, aprovado pela gestora.',
      category: 'hardware',
      priority: 'low',
      affected: 'me',
      status: 'approved',
      requesterId: 'e-ana',
      assignedTeam: 'N1',
      created: 14,
      updated: 3,
    }),
    t({
      id: 'INC-20150',
      type: 'INC',
      title: 'Senha do SAP bloqueada',
      description: 'Senha do SAP bloqueada após tentativas erradas.',
      category: 'access',
      priority: 'medium',
      affected: 'me',
      status: 'resolved',
      requesterId: 'e-ana',
      assignedTeam: 'N1',
      created: 6,
      updated: 4,
      resolved: 4,
    }),
    t({
      id: 'INC-19410',
      type: 'INC',
      title: 'Troca de senha da rede',
      description: 'Não consigo trocar a senha da rede pelo portal.',
      category: 'access',
      priority: 'medium',
      affected: 'me',
      status: 'resolved',
      requesterId: 'e-ana',
      assignedTeam: 'N1',
      created: 150,
      updated: 145,
      resolved: 145,
    }),
    // Other employees: used to prove privacy (never shown to Ana) and to fill the analyst console
    t({
      id: 'REQ-10460',
      type: 'REQ',
      title: 'Acesso ao SAP MM',
      description:
        'Preciso de acesso ao módulo MM do SAP para lançar pedidos de compra ainda hoje.',
      category: 'access',
      priority: 'high',
      affected: 'me',
      status: 'awaiting_analyst',
      requesterId: 'e-carla',
      assignedTeam: 'N1',
      created: 0,
      updated: 0,
    }),
    t({
      id: 'INC-20330',
      type: 'INC',
      title: 'VPN cai a cada 10 minutos',
      description: 'A VPN desconecta a cada 10 minutos desde segunda.',
      category: 'network_vpn',
      priority: 'medium',
      affected: 'me',
      status: 'in_progress',
      requesterId: 'e-diego',
      assignedTeam: 'N1',
      created: 2,
      updated: 1,
    }),
    t({
      id: 'INC-20402',
      type: 'INC',
      title: 'Impressora do 3º andar não imprime',
      description: 'A fila Nexo-Print não libera impressões no 3º andar.',
      category: 'hardware',
      priority: 'medium',
      affected: 'team',
      status: 'resolved',
      requesterId: 'e-bruno',
      assignedTeam: 'N1',
      created: 3,
      updated: 2,
      resolved: 2,
    }),
  ]
}

/** Employees and tickets only: no external calls, so the service can open its port right after. */
export async function seedIfEmpty(db: Db, now = new Date()): Promise<boolean> {
  if ((await db.select({ id: employees.id }).from(employees).limit(1)).length > 0) return false
  const rows = sampleTickets(now)
  await db.transaction(async (tx) => {
    await tx.insert(employees).values(EMPLOYEES)
    await tx.insert(tickets).values(rows)
    await tx.insert(ticketUpdates).values(
      rows.map((r) => ({
        ticketId: r.id,
        authorId: r.requesterId,
        kind: 'created' as const,
        body: r.description,
        createdAt: r.createdAt,
      })),
    )
  })
  return true
}

/**
 * Indexes the help center: embeds missing articles and re-embeds those produced by another
 * model (vectors from different models are not comparable). Idempotent and resumable:
 * each article is saved as soon as it is embedded, so a retry continues where it stopped.
 */
export async function syncHelpCenter(db: Db, { embed, model }: Embeddings) {
  const existing = new Map(
    (await db.select({ id: articles.id, model: articles.embeddingModel }).from(articles)).map(
      (a) => [a.id, a.model],
    ),
  )
  let added = 0
  let updated = 0
  for (const [id, title, body] of ARTICLES) {
    const current = existing.get(id)
    if (current === model) continue
    const embedding = await embed(`${title}. ${body}`, 'passage')
    if (current === undefined) {
      await db.insert(articles).values({ id, title, body, embedding, embeddingModel: model })
      added++
    } else {
      await db.update(articles).set({ embedding, embeddingModel: model }).where(eq(articles.id, id))
      updated++
    }
  }
  return { added, updated }
}
