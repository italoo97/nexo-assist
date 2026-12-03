import { LogOut, MessageSquare, UserRound } from 'lucide-react'
import { logout } from '@/app/login/actions'
import { initials, NexoMark } from '@/components/logo'
import { NavLink } from '@/components/nav-link'
import { requireRole } from '@/server/session'

export default async function EmployeeLayout({ children }: { children: React.ReactNode }) {
  const s = await requireRole('employee')
  return (
    <div className="flex h-dvh bg-paper">
      <aside className="hidden w-[232px] shrink-0 flex-col border-r border-rule bg-paper px-3 py-4 md:flex">
        <div className="flex items-center gap-2 px-2 text-ink">
          <NexoMark size={20} />
          <span className="text-[15px] font-bold">Nexo Assist</span>
        </div>
        <nav className="mt-6 flex flex-col gap-0.5" aria-label="Principal">
          <NavLink href="/" icon={<MessageSquare className="size-4" />}>
            Atendimento
          </NavLink>
          <NavLink href="/perfil" icon={<UserRound className="size-4" />}>
            Meu perfil
          </NavLink>
        </nav>
        <div className="flex-1" />
        <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
          <span className="grid size-[34px] place-items-center rounded-full bg-primary-soft text-[12.5px] font-semibold text-primary-text">
            {initials(s.name)}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[13.5px] font-semibold">{s.name}</span>
            <span className="block truncate text-xs text-ink-3">{s.email}</span>
          </span>
        </div>
        <form action={logout}>
          <button
            type="submit"
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-[13.5px] text-ink-2 hover:bg-desk"
          >
            <LogOut className="size-4" /> Sair
          </button>
        </form>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">{children}</main>
    </div>
  )
}
