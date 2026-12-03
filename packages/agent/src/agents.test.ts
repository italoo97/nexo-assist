import { describe, expect, it } from 'vitest'
import { DEFAULT_FALLBACKS, DEFAULT_PRIMARY, modelChain } from './agents'

describe('model chain', () => {
  it('orders the chain Haiku, then OpenRouter, then Gemini', () => {
    const chain = modelChain({
      ANTHROPIC_API_KEY: 'a',
      OPENROUTER_API_KEY: 'o',
      GOOGLE_API_KEY: 'g',
    })
    expect(chain).toEqual([DEFAULT_PRIMARY, ...DEFAULT_FALLBACKS])
    expect(chain.map((m) => m.split('/')[0])).toEqual([
      'anthropic',
      'openrouter',
      'openrouter',
      'openrouter',
      'google',
      'google',
    ])
  })

  it('skips models whose provider key is missing instead of failing on a 401', () => {
    const openrouterOnly = DEFAULT_FALLBACKS.filter((m) => m.startsWith('openrouter/'))
    expect(modelChain({ OPENROUTER_API_KEY: 'o' })).toEqual(openrouterOnly)
    expect(modelChain({ ANTHROPIC_API_KEY: 'a' })).toEqual([DEFAULT_PRIMARY])
    expect(modelChain({ GOOGLE_API_KEY: 'g' })).toEqual([
      'google/gemini-flash-latest',
      'google/gemini-flash-lite-latest',
    ])
  })

  it('honours NEXO_MODEL and NEXO_FALLBACK_MODELS without duplicates', () => {
    const env = {
      OPENROUTER_API_KEY: 'o',
      NEXO_MODEL: 'openrouter/x:free',
      NEXO_FALLBACK_MODELS: 'openrouter/y:free, openrouter/x:free',
    }
    expect(modelChain(env)).toEqual(['openrouter/x:free', 'openrouter/y:free'])
  })

  it('fails loudly when no model can be used', () => {
    expect(() => modelChain({})).toThrow(/No LLM available/)
  })
})
