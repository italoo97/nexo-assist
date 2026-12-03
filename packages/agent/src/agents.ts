import { Agent } from '@mastra/core/agent'
import { RESPOND_INSTRUCTIONS } from './respond'
import { UNDERSTAND_INSTRUCTIONS } from './understand'

/** Default: Claude Haiku. Any Mastra model-router id works (e.g. `openrouter/...`). */
export const DEFAULT_MODEL = 'anthropic/claude-haiku-5-5'

export function createAgents(model = process.env.NEXO_MODEL ?? DEFAULT_MODEL) {
  return {
    model,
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
