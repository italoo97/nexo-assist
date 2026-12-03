'use client'

import { useActionState } from 'react'
import { type LoginState, login } from './actions'

const initial: LoginState = { error: null, email: '' }

export function LoginForm() {
  const [state, action, pending] = useActionState(login, initial)
  return (
    <form action={action} className="flex w-full max-w-[380px] flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[28px] font-semibold tracking-tight">Entrar</h2>
        <p className="text-sm text-ink-3">Use seu e-mail corporativo e a senha da rede Nexo.</p>
      </div>

      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium">E-mail corporativo</span>
          <input
            name="email"
            type="email"
            required
            autoComplete="username"
            defaultValue={state.email}
            placeholder="ana.souza@nexo.com.br"
            className="h-11 rounded-[10px] border border-ink/15 px-3.5 text-[14.5px] outline-none placeholder:text-ink-3/70 focus:border-primary"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="flex justify-between text-[13px] font-medium">
            Senha <span className="font-normal text-primary-text">Esqueci minha senha</span>
          </span>
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            className="h-11 rounded-[10px] border border-ink/15 px-3.5 text-[14.5px] outline-none focus:border-primary"
          />
        </label>
        <label className="flex items-center gap-2 text-[13.5px] text-ink-2">
          <input name="remember" type="checkbox" defaultChecked className="size-4 accent-cta" />{' '}
          Manter conectado neste computador
        </label>
      </div>

      {state.error && (
        <p
          role="alert"
          className="rounded-lg bg-danger-soft px-3 py-2 text-[13.5px] text-danger-text"
        >
          {state.error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="h-11 rounded-[10px] bg-cta text-[14.5px] font-semibold text-white hover:bg-cta-hover disabled:opacity-60"
      >
        {pending ? 'Entrando…' : 'Entrar'}
      </button>
      <p className="text-center text-xs text-ink-3">
        Demonstração: qualquer senha. Funcionária: ana.souza@nexo.com.br · Analista:
        rafael.lima@nexo.com.br
      </p>
    </form>
  )
}
