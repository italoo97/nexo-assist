import { Agent } from '@mastra/core/agent'
import { RESPOND_INSTRUCTIONS } from './respond'
import { UNDERSTAND_INSTRUCTIONS } from './understand'

/**
 * Claude Haiku first. On rate limits, 5xx or timeouts: free OpenRouter models, then
 * Hugging Face (a separate quota, billed against the account's monthly credits).
 */
export const DEFAULT_PRIMARY = 'anthropic/claude-haiku-5-5'
export const DEFAULT_FALLBACKS = [
  'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free',
  'openrouter/nvidia/nemotron-3.5-lightning:free',
  'openrouter/baidu/ernie-5.5-flash-preview:free',
  'huggingface/openai/gpt-oss-120b',
]

const KEY_FOR_PROVIDER: Record<string, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  huggingface: 'HF_TOKEN',
  openai: 'OPENAI_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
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

export function createAgents(chain = modelChain()) {
  // One retry per model for transient errors; a rate limit moves on to the next model.
  const model = chain.map((m) => ({ model: m, maxRetries: 1 }))
  return {
    chain,
    understander: new Agent({
      id: 'nexo-understand',
      name: 'Nexo Assist · entendimento',
      instructions: UNDERSTAND_INSTRUCTIONS,
      model,
    }),
    responder: new Agent({
      id: 'nexo-respond',
      name: 'Nexo Assist · resposta',
      instructions: RESPOND_INSTRUCTIONS,
      model,
    }),
  }
}
export type NexoAgents = ReturnType<typeof createAgents>
