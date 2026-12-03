import { TopBar } from '@/components/top-bar'
import { requireRole } from '@/server/session'

export default async function ProfilePage() {
  const s = await requireRole('employee')
  return (
    <>
      <TopBar section="Meu perfil" />
      <div className="mx-auto w-full max-w-[640px] px-6 py-10">
        <h1 className="text-[28px] font-semibold tracking-tight">Meu perfil</h1>
        <p className="mt-1 text-sm text-ink-3">Seus dados de acesso ao service desk de TI.</p>
        <dl className="mt-8 divide-y divide-rule rounded-2xl border border-rule">
          <Row label="Nome">{s.name}</Row>
          <Row label="E-mail corporativo">
            {s.email}{' '}
            <span className="ml-2 rounded-md bg-desk px-2 py-0.5 text-xs text-ink-3">
              Gerenciado pela TI
            </span>
          </Row>
          <Row label="Departamento">{s.department}</Row>
          <Row label="Senha">
            <span className="text-ink-3">Redefina em senha.nexo.com.br</span>
          </Row>
        </dl>
      </div>
    </>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[180px_1fr] items-center gap-4 px-5 py-4 text-[14.5px]">
      <dt className="text-ink-3">{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}
