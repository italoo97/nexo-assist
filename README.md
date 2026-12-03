# Nexo Assist

[![CI](https://github.com/italoo97/nexo-assist/actions/workflows/ci.yml/badge.svg)](https://github.com/italoo97/nexo-assist/actions/workflows/ci.yml)

Agent de atendimento do service desk de TI da Nexo. O funcionário descreve o problema num chat; o agent consulta os chamados dele, busca na central de ajuda, abre ou atualiza chamados e chama um analista quando precisa. Do outro lado, o analista atende pelo console.

**Princípio do projeto: o modelo entende, o código decide.** O LLM interpreta a mensagem; todas as regras do service desk (Anexo A) estão em código TypeScript puro e testado. Cada resposta mostra o que o agent entendeu, o que fez, com que confiança e qual regra decidiu.

## Como rodar

Requisitos: Node 22+ e pnpm (`corepack enable`). Não precisa de Docker nem de banco instalado: em desenvolvimento cada serviço usa um Postgres embutido (PGlite) em `./data`.

```bash
pnpm install
cp .env.example .env      # ANTHROPIC_API_KEY e/ou OPENROUTER_API_KEY, TICKET_SERVICE_TOKEN, SESSION_SECRET
pnpm dev                  # ticket-service em :4000 e web em :3000
```

Abra http://localhost:3000. Login com qualquer senha:

| Quem | E-mail | Para ver |
|---|---|---|
| Funcionária | `ana.souza@nexo.com.br` | Chat (Telas 2 e 3). Tem um chamado vencido, um em andamento, uma requisição aprovada e dois resolvidos |
| Analista N2 | `rafael.lima@nexo.com.br` | Console (Telas 4 e 5) |

Outros funcionários: `carla.mendes`, `bruno.tavares`, `diego.ramos`, `elisa.prado` (`@nexo.com.br`).

Na primeira execução o ticket-service baixa o modelo de embeddings (~120 MB) e cria os dados de exemplo. As datas são relativas ao dia de hoje, então o INC-20311 está sempre vencido.

```bash
pnpm test        # 38 testes: regras do Anexo A, política do agent, ticket-service
pnpm eval        # eval de decisões com o modelo real (25 casos)
pnpm typecheck && pnpm lint
```

**Roteiro de 3 minutos:** como Ana, escreva "Meu notebook não conecta na VPN, erro 809. Uso Windows 11" e clique nas opções até confirmar o chamado. Depois pergunte "qual o status do meu chamado?", escolha o INC-20311 e peça um analista. Entre como Rafael, assuma a conversa e responda. Em qualquer resposta do agent, clique em **Por quê?**.

## Arquitetura

```mermaid
flowchart LR
  subgraph web["apps/web (Next.js)"]
    UI["Chat do funcionário<br/>Console do analista"] --> API["/api/chat (SSE)<br/>server actions"]
    API --> DBW[("conversas, mensagens,<br/>traces, estado")]
  end
  API --> AG["packages/agent<br/>workflow Mastra"]
  AG --> LLM(("LLM"))
  AG --> TC["packages/ticket-client<br/>retry + backoff + timeout"]
  API --> TC
  TC -- "HTTP + token de serviço<br/>X-Actor-Id" --> TS["apps/ticket-service (Hono)<br/>sistema legado simulado"]
  TS --> DBT[("chamados, funcionários,<br/>artigos + pgvector")]
  AG -.-> DOM["packages/domain<br/>regras do Anexo A"]
  TS -.-> DOM
```

| Pacote | Responsabilidade |
|---|---|
| `packages/domain` | Regras do Anexo A em funções puras: matriz de prioridade (impacto × urgência), SLA em horas úteis (seg–sex, 8h–18h, UTC-3), chamado vencido, reabertura em até 7 dias, regras de transferência. Sem I/O. |
| `apps/ticket-service` | O "sistema legado": API HTTP separada com o próprio banco. Consulta, cria, complementa, reabre e transfere chamados, e busca na central de ajuda. Simula quedas de alguns segundos (`LEGACY_FAILURE_RATE`). |
| `packages/ticket-client` | Client HTTP tipado do legado: timeout, retry com backoff exponencial só para erros 5xx e de rede, erros tipados. |
| `packages/agent` | O agent: workflow Mastra com os passos de cada turno, política de decisão, prompts e eval. |
| `apps/web` | Interface (Next.js 16 + Tailwind v4 com os tokens do protótipo), sessão, persistência das conversas e streaming. |

**Por que dois bancos.** O sistema de chamados é legado e de outra equipe; o app só fala com ele pela API. Por isso cada serviço tem o próprio banco: chamados no ticket-service, conversas no web. No deploy gratuito os dois dividem um Postgres, cada um com a sua tabela de migrations; em produção seriam bancos separados.

**Persistência.** Conversas, mensagens, traces e o estado de cada conversa (`agent`, `waiting_analyst`, `analyst`, `closed`), além do passo pendente do agent (rascunho aguardando confirmação, pergunta feita etc.), ficam no Postgres. Reiniciar a aplicação não perde nada, e o funcionário continua de onde parou (história 6).

## Como o agent decide

Cada mensagem passa por um workflow Mastra de 5 passos. Cada passo vira uma linha no trace, transmitida ao vivo por SSE:

1. **Contexto (código).** Busca os chamados do funcionário e os artigos da central de ajuda mais parecidos com a mensagem (pgvector; o ticket-service marca como relevantes os que passam do limiar do modelo de embeddings). O `employeeId` vem da sessão, nunca do modelo.
2. **Entender (LLM, saída estruturada).** Uma única chamada recebe a mensagem, o histórico recente, os chamados do funcionário, os artigos candidatos e o estado da conversa. Devolve `intent`, entidades (chamado citado ou duplicado, artigo aplicável, tipo, categoria, afetados, urgência), `confidence`, `reason` e um resumo para o analista. É o modelo que lê as condições do artigo: "erro 809 só vale para Windows 10" não resolve o caso de quem usa Windows 11. **Cliques em opções rápidas pulam esse passo**, porque já chegam estruturados (custo zero e sem ambiguidade).
3. **Decidir (código, `decide.ts`).** Função pura que aplica o Anexo A sobre o entendimento e o estado:
   - pediu analista → transfere (mesmo no meio de outro fluxo);
   - confiança < 60% ou mensagem incompreensível → pede para reformular **uma vez**; se continuar, transfere;
   - fora de TI → redireciona;
   - dúvida com artigo aplicável → responde pela central de ajuda;
   - problema novo: artigo aplicável primeiro; chamado aberto sobre o mesmo problema → propõe **atualizar** (sem duplicar); resolvido há ≤ 7 dias → propõe **reabrir**; senão pergunta o que falta (quem é afetado, urgência), calcula prioridade e prazo, e mostra o **rascunho**;
   - nada é criado ou alterado sem **confirmação**; prioridade crítica → cria e transfere para o N2;
   - consulta sem número → lista os chamados abertos para escolher; vencido → **oferece** um analista (Tela 3);
   - chamado que não é do funcionário → "não encontrado", sem confirmar que existe.
4. **Agir (código).** Executa no ticket-service o que foi decidido. A criação usa uma chave de idempotência derivada da conversa e do rascunho: um retry, ou um duplo clique em "Confirmar", nunca cria dois chamados.
5. **Responder (LLM, streaming).** O modelo redige a resposta a partir da decisão e de fatos já calculados (números, prazos, status). Ele não decide nada. Os cards (rascunho, chamado, lista, artigo) vêm dos dados estruturados, não do texto.

**Transparência.** Acima de cada resposta aparecem as ações ("consultou seus chamados", "classificou a prioridade"…). O botão **Por quê?** abre o trace do turno: o que entendeu (intenção, confiança e motivo, entidades), o que decidiu e **qual regra** do service desk aplicou, cada passo com detalhe e duração, além do modelo, tokens e tempo total. O mesmo trace aparece no console, para o analista entender por que a conversa chegou até ele.

**Transferência.** A conversa passa a `waiting_analyst` com um resumo do caso, o motivo e o prazo de contato. A partir daí o agent **não é chamado**: as mensagens do funcionário são salvas e chegam ao analista. O analista assume (o agent continua pausado), devolve ao agent (o estado é zerado) ou encerra. A transferência da conversa não depende do legado: se anotar no chamado falhar, a conversa chega ao analista mesmo assim.

## Fila do analista

O console funciona como uma fila de atendimento (`apps/web/src/server/console-queue.ts`, com testes):

- **Abas por tipo:** Todas · Aguardando · Minhas · Agent · Encerradas, cada uma com contador; o ícone de conversas mostra quantas aguardam alguém.
- **Fila justa:** em *Aguardando*, quem espera **há mais tempo fica no topo** (primeiro a chegar, primeiro a ser atendido), com "aguardando há 12 min" atualizando sozinho. Em *Todas*, as que aguardam ficam fixadas no topo nessa ordem, depois as minhas com mensagem sem resposta e, por fim, o resto por atividade recente.
- **Destaque como conversa não lida:** o que precisa de uma pessoa (ninguém assumiu, ou é minha e o funcionário está esperando resposta) aparece em negrito, com barra lateral e **contador de mensagens sem resposta**, isto é, as mensagens do funcionário desde a última resposta do agent ou do analista, calculadas numa única query.
- Conversas em que o agent pediu ajuda mostram a confiança ("agent pediu ajuda (41%)") e o resumo do caso no topo da conversa.

## Tempo real entre funcionário e analista

Quando a conversa está com uma pessoa, as mensagens, as mudanças de estado (transferida, assumida, devolvida, encerrada) e o **"digitando…"** chegam na hora, por **SSE + `LISTEN/NOTIFY` do Postgres** (`apps/web/src/server/realtime.ts`):

- toda escrita passa por `addMessage`/`updateConversation`, que publicam um evento num único canal do Postgres (`nexo_events`); cada instância do app faz `LISTEN` nele e distribui para as suas conexões SSE;
- o evento só diz **o que mudou** ("a conversa X mudou", "Ana está digitando"), nunca o conteúdo. O cliente busca os dados de novo pelas rotas normais, que conferem sessão e papel. Assim nada vaza por quem está ouvindo;
- o funcionário só recebe eventos das **próprias** conversas, e o stream do console só aceita analistas;
- o "digitando…" é um POST com throttle (no máximo um a cada 3 s), não é persistido e só vale em conversa com pessoa;
- reconexão automática do `EventSource` e polling de 30 s como rede de segurança; no dev (PGlite, um processo só), o mesmo barramento roda em memória.

Testei o caminho de produção com um Postgres real: os eventos chegam aos dois lados, outra funcionária conectada não recebe nada e o "digitando…" funciona nos dois sentidos.

**Abordagens consideradas**

| | Por que considerei | Por que não escolhi agora |
|---|---|---|
| **Cloudflare Durable Objects** | Um objeto por conversa com WebSocket: estado e conexões juntos, baixa latência na borda e isolamento natural (cada conversa no seu próprio objeto) | Exigiria uma segunda plataforma (o app roda em Node no Render), outro deploy, autenticação compartilhada entre os dois e uma **segunda fonte de estado** para sincronizar com o Postgres, que já guarda mensagens e modo da conversa. Faz sentido se o produto migrar para a Cloudflare ou se o tempo real virar o centro do produto |
| **WebSocket** | Canal bidirecional, ideal para presença, "digitando…", confirmação de leitura e alta frequência de eventos | O que faltava era só **servidor → cliente**: o envio já é POST, com sessão, validação e rate limit. O App Router do Next não aceita upgrade de WebSocket (exigiria servidor customizado ou serviço à parte), e reconexão, heartbeat e proteção de origem (CSWSH) ficariam por nossa conta. Eu migraria se presença e eventos em alta frequência ganhassem peso, provavelmente num serviço dedicado |
| **SSE + `LISTEN/NOTIFY`** (escolhida) | Nativo no Next (o mesmo mecanismo do streaming do agent), usa o cookie de sessão, reconecta sozinho, escala para várias instâncias pelo Postgres | Unidirecional (o envio segue por POST) e uma conexão aberta por aba |

## Como garanti a qualidade das decisões

- **Política testada sem LLM.** `decide.test.ts` reproduz as Telas 2 e 3 e cada regra do Anexo A com o entendimento mockado: fluxo de abertura, duplicidade, reabertura, crítico → N2, vencido → oferta, privacidade, escopo, confiança baixa. Roda em milissegundos no `pnpm test`.
- **Regras de domínio testadas.** SLA em horas úteis com casos de borda (sexta à noite, sábado, antes das 8h), matriz de prioridade e janela de reabertura.
- **Eval com o modelo real** (`pnpm eval`, `packages/agent/evals`). São 25 frases com intenção e ação esperadas, incluindo armadilhas: 809 no Windows 11 × Windows 10, pedir o chamado de outra pessoa, férias e reembolso, "o notebook continua lento" (duplicado), "o SAP bloqueou de novo" (reabrir), equipe parada (crítico), compromisso hoje (alta), rascunho editado por texto, mensagem sem sentido. O eval é mais rígido que a produção, porque o modelo vê todos os artigos e não só os recuperados.
  Resultado com o Nemotron 3 Ultra, o primeiro fallback (02/12/2026): **25/25 ações corretas e 25/25 intenções**. O relatório é gerado em `packages/agent/evals/report.md`.
- **Testes do ticket-service** com PGlite em memória: privacidade (404 para chamado de outro funcionário), token obrigatório, idempotência, reabertura e quedas simuladas que terminam sozinhas.
- **Teste ponta a ponta manual** das 5 telas. Ele encontrou e corrigiu dois bugs reais: retries que prolongavam a queda simulada e o banco embutido corrompido por falta de shutdown gracioso.

## CI

O GitHub Actions roda em todo push e PR (`.github/workflows/ci.yml`):

- **Qualidade:** lint (Biome), typecheck estrito dos 5 pacotes e os testes (Vitest).
- **Build e boot:** build de produção do Next e `scripts/smoke.sh`, que sobe os dois serviços em modo produção e confere que funcionam juntos. Não precisa de chave de LLM. Verifica:
  - o seed e a busca semântica com o modelo local (o erro 809 encontra o artigo certo);
  - a privacidade: chamado de outro funcionário dá 404 e o analista consegue ler;
  - token obrigatório no ticket-service;
  - rotas do web protegidas (401 ou redirect para o login).

O **eval de decisões** (`.github/workflows/eval.yml`) roda sob demanda, porque gasta cota do modelo. Ele publica o relatório no resumo do job e **falha se a acurácia ficar abaixo de 90%** (`EVAL_MIN_ACCURACY`). No Render, `autoDeployTrigger: checksPass` faz o deploy só depois que o CI passa.

## Modelo

**Principal: Claude Haiku** (`anthropic/claude-haiku-5-5`). É rápido (respostas em ~1–2 s), bom em saída estruturada e barato, o que combina com a exigência de respostas rápidas e uso consciente do modelo.

**Fallback automático**, na ordem:
1. OpenRouter, modelos gratuitos:
   1. `nvidia/nemotron-3-ultra-550b-a55b:free`: entre os gratuitos testados, o que mais se aproximou do Haiku nesta tarefa (25/25 no eval);
   2. `nvidia/nemotron-3.5-lightning:free`;
   3. `baidu/ernie-5.5-flash-preview:free`.
2. Gemini (`google/gemini-flash-latest` e `google/gemini-flash-lite-latest`, plano gratuito do Google AI Studio): **outra cota, independente do OpenRouter**, com a mesma `GOOGLE_API_KEY` dos embeddings do deploy. São dois modelos porque um só pode passar minutos "com alta demanda" (503).

O fallback é nosso (`packages/agent/src/fallback.ts`), e não o nativo do Mastra. O nativo não tem tempo máximo por modelo: em produção, um Gemini sobrecarregado segurou a mensagem por 5 minutos (o timeout padrão do Node) antes de devolver 503. Ele também não informa qual modelo falhou. O nosso:
- dá **20 s para entender e 30 s para responder** a cada modelo e então passa para o próximo;
- tem um **circuit breaker**: um modelo que falhou fica de fora por 1 min (sobrecarga ou timeout), 5 min (limite de uso) ou 1 h (chave inválida), em vez de ser tentado de novo a cada mensagem;
- na resposta em streaming, só troca de modelo **antes do primeiro token**, para não duplicar texto;
- registra **cada troca no trace** ("gemini-flash-latest indisponível, tentando o próximo modelo"), além do modelo que respondeu de fato.

**Chaves ausentes:** `modelChain()` monta a cadeia só com os modelos cuja chave de provedor está configurada: sem `ANTHROPIC_API_KEY`, o app roda direto nos gratuitos, sem quebrar. A cadeia é configurável por `NEXO_MODEL` e `NEXO_FALLBACK_MODELS`.

Limites: o OpenRouter limita os modelos `:free` por dia e **por chave, somando todos eles**, e o Gemini tem limites por minuto e por dia no plano gratuito. Os fallbacks cobrem picos e quedas, não volume. O volume fica com o Haiku.

**Custo por conversa.** São no máximo 2 chamadas por mensagem livre: entendimento (~1,9 mil tokens de entrada) e resposta. Cliques em opções usam 1 chamada. A busca na central de ajuda usa embeddings locais (`intfloat/multilingual-e5-small`), sem custo por chamada. O prompt leva só a lista compacta dos chamados, os artigos recuperados e as últimas 6 mensagens, não o histórico inteiro.

## Segurança e privacidade

- Chaves e segredos só via variáveis de ambiente (`.env` fora do git, `.env.example` documentado).
- **Privacidade em duas camadas:** o agent só recebe os chamados do funcionário logado (o id vem da sessão, nunca do modelo), e o ticket-service também valida, por `X-Actor-Id`, que o chamado é de quem pede ou que quem pede é analista. Para os outros, responde 404 e não confirma nem que o chamado existe.
- O ticket-service só aceita chamadas com o token de serviço do backend.
- Sessão em cookie `httpOnly` assinado com HMAC (`SESSION_SECRET`). Rotas e ações conferem o papel (funcionário ou analista).
- Uma conversa só aceita mensagem do analista que a assumiu.
- Validação com zod em todas as fronteiras (API, server actions, saída do modelo).

## Deploy (Render)

O `render.yaml` cria o ticket-service, o web e um Postgres gratuitos:

1. Render → **New → Blueprint** → escolha este repositório.
2. Informe `GOOGLE_API_KEY` (nos dois serviços: embeddings no ticket-service e último fallback de LLM no web), `ANTHROPIC_API_KEY` e `OPENROUTER_API_KEY` e, depois que o ticket-service subir, `TICKET_SERVICE_URL` (a URL pública dele). `TICKET_SERVICE_TOKEN` e `SESSION_SECRET` são gerados pelo Render.

**Memória (512 MB no plano gratuito).** O modelo de embeddings local ocupa ~700 MB, então no deploy a busca usa os **embeddings do Gemini** (`EMBEDDINGS=gemini`, 384 dimensões, plano gratuito), e a biblioteca local nem é carregada. Cada provedor tem a sua escala de similaridade, por isso o limiar de relevância fica no ticket-service, junto do modelo. Cada vetor guarda o modelo que o gerou: se o provedor mudar, os artigos são reprocessados no boot, em vez de comparar vetores incompatíveis. Medido: web ≈ 130 MB (≈ 300 MB com o Mastra carregado) e ticket-service ≈ 170 MB. Os serviços sobem com `node` direto, sem `pnpm` em runtime.

**Proteção contra abuso e custo:** limite de 20 mensagens a cada 10 min por pessoa e 40 por IP, teto diário global (`DAILY_TURN_LIMIT`), 30 mensagens por sessão e 10 tentativas de login por minuto por IP. No plano gratuito do Render os serviços hibernam: a primeira requisição depois de um tempo parado demora para acordar.

## Principais trade-offs

| Decisão | Por quê | Custo |
|---|---|---|
| LLM só entende; política em código | Decisões previsíveis, testáveis e explicáveis, com regra nomeada no trace | Casos não previstos caem em "reformular" ou transferência, em vez de o modelo improvisar |
| Workflow linear em vez de agent livre com tools | Menos chamadas, menor custo, trace claro, fácil de mudar ao vivo | Menos flexível para fluxos abertos |
| Estado da conversa no nosso banco, não no workflow | O workflow fica sem estado e o reinício não perde nada | O estado pendente (`Pending`) é modelado à mão |
| Busca antes do LLM | O modelo vê os artigos candidatos e decide se se aplicam numa só chamada | Busca roda em toda mensagem livre (local, ~20 ms) |
| Haiku + fallback gratuito | Rápido no caminho normal e continua respondendo se o provedor principal limitar ou cair | Respostas do fallback são mais lentas (~10 s) e um pouco menos precisas; a troca custa alguns segundos |
| PGlite no dev | `pnpm dev` sem Docker nem Postgres instalado | Um processo por diretório; exige shutdown limpo (implementado) |
| SSE + `LISTEN/NOTIFY` no tempo real humano | Sem infraestrutura nova, seguro (eventos sem conteúdo) e escala por instância | Unidirecional; presença em alta frequência pediria WebSocket (ver Tempo real) |
| Rate limit e lock em memória | Uma instância no deploy | Com várias instâncias: Redis e lock de linha no banco |

## O que faria com mais tempo

- Rodar o eval no CI a cada mudança de prompt, comparando com o resultado anterior, e ampliar os casos com conversas reais anonimizadas.
- Reavaliar a confiança com uma segunda opinião barata nos casos de 0,5–0,7, antes de transferir.
- Indicador de SLA da conversa transferida e presença (online/offline) do funcionário no console.
- Calendário de feriados no cálculo de horas úteis.
- Métricas do produto a partir dos traces: % resolvido sem fila, taxa de transferência por motivo, custo e latência por conversa.
- Testes end-to-end com Playwright para as 5 telas.
- Autenticação real (SSO corporativo) no lugar da senha de demonstração.
