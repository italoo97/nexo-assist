import { Agent } from '@mastra/core/agent'
import { RESPOND_INSTRUCTIONS } from './respond'
import { UNDERSTAND_INSTRUCTIONS } from './understand'

/**
 * Claude Haiku first. On rate limits, 5xx or timeouts: free OpenRouter models, then
 * Gemini (Google AI Studio free tier: a quota independent from OpenRouter's). Two Gemini
 * models, because a single one can be "experiencing high demand" (503) for minutes.
 */
export const DEFAULT_PRIMARY = 'anthropic/claude-haiku-5-5'
export const DEFAULT_FALLBACKS = [
  'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free',
  'openrouter/nvidia/nemotron-3.5-lightning:free',
  'openrouter/baidu/ernie-5.5-flash-preview:free',
  'google/gemini-flash-latest',
  'google/gemini-flash-lite-latest',
]

const KEY_FOR_PROVIDER: Record<string, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  huggingface: 'HF_TOKEN',
  openai: 'OPENAI_API_KEY',
  google: 'GOOGLE_API_KEY',
}

/**
 * The model chain, keeping only models whose provider key is set: a missing key is a 401,
 * and Mastra only falls back on rate limits, 5xx and timeouts, so it would break the chain.
 */
export function modelChain(env: Record<string, string | undefined> = process.env): string[] {
  const primary = env.NEXO_MODEL?.trim() || DEFAULT_PRIMARY
  const fallbacks = env.NEXO_FALLBACK_MODELS?.split(',').map((m) => m.trim()) ?? DEFAULT_FALLBACKS
  const chain = [...new Set([primary, ...fallbacks].filter(Boolean))].filter((m) => {
    const key = KEY_FOR_PROVIDER[m.split('/')[0] ?? '']
    return !key || Boolean(env[key])
  })
  if (chain.length === 0)
    throw new Error('No LLM available: set ANTHROPIC_API_KEY and/or OPENROUTER_API_KEY')
  return chain
}

/**
 * One Mastra Agent per (role, model), created on first use. The fallback across models is
 * ours (see fallback.ts): per-model timeout, circuit breaker and a trace of every switch.
 */
export function createAgents(chain = modelChain()) {
  const cache = new Map<string, Agent>()
  const agentFor = (role: 'understand' | 'respond', model: string): Agent => {
    const key = `${role}:${model}`
    let agent = cache.get(key)
    if (!agent) {
      agent =
        role === 'understand'
          ? new Agent({
              id: 'nexo-understand',
              name: 'Nexo Assist · entendimento',
              instructions: UNDERSTAND_INSTRUCTIONS,
              model,
            })
          : new Agent({
              id: 'nexo-respond',
              name: 'Nexo Assist · resposta',
              instructions: RESPOND_INSTRUCTIONS,
              model,
            })
      cache.set(key, agent)
    }
    return agent
  }
  return { chain, agentFor }
}
export type NexoAgents = ReturnType<typeof createAgents>
