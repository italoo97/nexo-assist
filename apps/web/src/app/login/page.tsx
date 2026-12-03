import { redirect } from 'next/navigation'
import { NexoMark } from '@/components/logo'
import { publicStats } from '@/server/conversations'
import { getSession } from '@/server/session'
import { LoginForm } from './form'

export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const session = await getSession()
  if (session) redirect(session.role === 'analyst' ? '/console' : '/')
  const stats = await publicStats().catch(() => null)

  return (
    <main className="flex min-h-screen bg-paper">
      <section className="hidden w-[55%] max-w-[800px] flex-col justify-between bg-ink px-16 pt-10 pb-12 text-white lg:flex">
        <div className="flex items-center gap-2.5">
          <NexoMark />
          <span className="text-[17px] font-bold tracking-tight">Nexo Assist</span>
        </div>

        <div className="flex flex-col gap-9">
          <div className="flex flex-col gap-4">
            <p className="text-[13.5px] font-medium text-white/55">Service desk de TI da Nexo</p>
            <h1 className="font-display text-[54px] leading-[1.04] tracking-[-0.02em]">
              Seu problema de TI, resolvido em uma conversa.
            </h1>
            <p className="max-w-[520px] text-base leading-relaxed text-white/65">
              Descreva o que está acontecendo. O assistente consulta seus chamados, busca na central
              de ajuda e chama um analista quando precisa.
            </p>
          </div>
          <div className="pl-24">
            <div className="flex w-[500px] max-w-full flex-col gap-2.5 rounded-2xl border border-white/10 bg-white/[0.04] p-[18px]">
              <div className="flex justify-end">
                <p className="rounded-[12px_12px_4px_12px] bg-paper px-3.5 py-2 text-sm text-ink">
                  Meu notebook não conecta na VPN. Erro 809.
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs text-white/55">
                  <b className="font-semibold text-white">Nexo Assist</b> · consultou seus chamados
                  · criou um chamado
                </p>
                <p className="w-fit max-w-[400px] rounded-[4px_12px_12px_12px] bg-white/10 px-3.5 py-2 text-sm">
                  Pronto: abri o chamado com prioridade alta. Um analista fala com você em até 4 h
                  úteis.
                </p>
              </div>
            </div>
          </div>
        </div>

        <dl className="grid grid-cols-3 gap-6 border-t border-white/10 pt-6">
          <Stat
            value={stats?.avgResponseS ? `${stats.avgResponseS} s` : '—'}
            label="resposta do assistente, em média"
          />
          <Stat
            value={stats?.noQueuePct != null ? `${stats.noQueuePct}%` : '—'}
            label="resolvidos sem fila"
          />
          <Stat value={String(stats?.waiting ?? 0)} label="conversas aguardando analista" />
        </dl>
      </section>

      <section className="flex flex-1 flex-col px-6 py-8 sm:px-12">
        <p className="text-right text-[13px] text-ink-3">
          Problema para entrar? <span className="font-medium text-ink">Ligue no ramal 4000</span>
        </p>
        <div className="flex flex-1 items-center justify-center">
          <LoginForm />
        </div>
        <footer className="flex justify-between text-xs text-ink-3">
          <span>© 2026 Nexo · Service desk de TI</span>
          <span>Privacidade e uso de dados</span>
        </footer>
      </section>
    </main>
  )
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dd className="font-display text-3xl">{value}</dd>
      <dt className="text-[13px] text-white/55">{label}</dt>
    </div>
  )
}
