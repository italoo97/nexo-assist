export function TopBar({ section, status }: { section: string; status?: React.ReactNode }) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-rule px-6">
      <p className="text-[13.5px] text-ink-3">
        Service desk de TI <span className="px-1">/</span>{' '}
        <span className="font-medium text-ink">{section}</span>
      </p>
      {status}
    </header>
  )
}
