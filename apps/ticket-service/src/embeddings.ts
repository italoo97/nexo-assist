import type { FeatureExtractionPipeline } from '@huggingface/transformers'
import { EMBEDDING_DIMENSIONS } from './db/schema'

export type Embed = (text: string, kind: 'query' | 'passage') => Promise<number[]>

export interface Embeddings {
  /** Stored next to each vector: vectors from different models are not comparable. */
  model: string
  /** Similarity from which an article counts as relevant. Each model has its own scale. */
  minScore: number
  embed: Embed
}

/**
 * EMBEDDINGS selects the provider (default: local).
 * - local:  intfloat/multilingual-e5-small via transformers.js. No key or per-call cost,
 *           but ~700 MB of RAM (dev, CI).
 * - hf:     the same model on the Hugging Face Inference API (identical vectors; needs credits).
 * - gemini: Google's gemini-embedding at 384 dims (free tier; fits 512 MB hosts).
 */
export function embeddingsFromEnv(
  env: Record<string, string | undefined> = process.env,
): Embeddings {
  const kind = env.EMBEDDINGS ?? 'local'
  const e5 = 'intfloat/multilingual-e5-small'
  if (kind === 'local')
    return { model: e5, minScore: 0.86, embed: (t, k) => embedLocal(`${k}: ${t}`) }
  if (kind === 'hf') {
    const token = required(env, 'HF_TOKEN')
    return { model: e5, minScore: 0.86, embed: (t, k) => embedHf(`${k}: ${t}`, token) }
  }
  if (kind === 'gemini') {
    const key = env.GOOGLE_API_KEY ?? required(env, 'GOOGLE_GENERATIVE_AI_API_KEY')
    const model = env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-2'
    // ponytail: threshold calibrated on the sample articles; recalibrate with more content.
    const minScore = Number(env.GEMINI_MIN_SCORE ?? 0.6)
    return {
      model: `${model}@${EMBEDDING_DIMENSIONS}`,
      minScore,
      embed: (t, k) => embedGemini(t, k, model, key),
    }
  }
  throw new Error(`EMBEDDINGS must be local, hf or gemini (got "${kind}")`)
}

function required(env: Record<string, string | undefined>, key: string): string {
  const v = env[key]
  if (!v) throw new Error(`${key} is required for EMBEDDINGS=${env.EMBEDDINGS}`)
  return v
}

let extractor: Promise<FeatureExtractionPipeline> | undefined

async function embedLocal(input: string): Promise<number[]> {
  // Imported lazily: the library alone costs ~230 MB of memory, which remote providers never pay.
  // A devDependency: production installs (--prod) skip its ~450 MB of ONNX runtimes.
  extractor ??= import('@huggingface/transformers').then(
    ({ pipeline }) =>
      pipeline('feature-extraction', 'Xenova/multilingual-e5-small', { dtype: 'q8' }),
    () => {
      throw new Error(
        'EMBEDDINGS=local needs dev dependencies (pnpm install without --prod); use EMBEDDINGS=gemini in production',
      )
    },
  )
  const out = await (await extractor)(input, { pooling: 'mean', normalize: true })
  return Array.from(out.data as Float32Array)
}

const HF_URL =
  'https://router.huggingface.co/hf-inference/models/intfloat/multilingual-e5-small/pipeline/feature-extraction'

async function embedHf(input: string, token: string): Promise<number[]> {
  const out = (await post(
    HF_URL,
    { authorization: `Bearer ${token}` },
    { inputs: input, normalize: true },
  )) as number[] | number[][]
  // Sentence models return the pooled vector; some deployments wrap it in one more array.
  return normalize((Array.isArray(out[0]) ? out[0] : out) as number[])
}

async function embedGemini(
  text: string,
  kind: 'query' | 'passage',
  model: string,
  key: string,
): Promise<number[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`
  const out = (await post(
    url,
    { 'x-goog-api-key': key },
    {
      content: { parts: [{ text }] },
      taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
      outputDimensionality: EMBEDDING_DIMENSIONS,
    },
  )) as { embedding: { values: number[] } }
  // Truncated (Matryoshka) Gemini vectors are not unit length: normalize for cosine.
  return normalize(out.embedding.values)
}

/** POST with a short retry on 429/503 (cold models, free-tier bursts). */
async function post(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
    if ((res.status === 429 || res.status === 503) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * attempt))
      continue
    }
    if (!res.ok) throw new Error(`embeddings ${res.status}: ${(await res.text()).slice(0, 200)}`)
    return res.json()
  }
}

function normalize(v: number[]): number[] {
  const n = Math.hypot(...v) || 1
  return v.map((x) => x / n)
}
