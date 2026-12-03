import type { FeatureExtractionPipeline } from '@huggingface/transformers'

export type Embed = (text: string, kind: 'query' | 'passage') => Promise<number[]>

/**
 * intfloat/multilingual-e5-small everywhere, so vectors are interchangeable:
 * - with HF_TOKEN: Hugging Face Inference API (deploy: the local model needs ~700 MB,
 *   more than the 512 MB of Render's free plan);
 * - without it: local ONNX export via transformers.js (dev: no key, no per-call cost).
 * e5 expects the "query:" / "passage:" prefixes to tell questions from documents.
 */
export const embed: Embed = (text, kind) => {
  const input = `${kind}: ${text}`
  return process.env.HF_TOKEN ? embedRemote(input, process.env.HF_TOKEN) : embedLocal(input)
}

const HF_URL =
  'https://router.huggingface.co/hf-inference/models/intfloat/multilingual-e5-small/pipeline/feature-extraction'

async function embedRemote(input: string, token: string): Promise<number[]> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(HF_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ inputs: input, normalize: true }),
      signal: AbortSignal.timeout(15_000),
    })
    // 503 while the model warms up on HF's side; worth a couple of short waits.
    if (res.status === 503 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * attempt))
      continue
    }
    if (!res.ok) throw new Error(`HF embeddings ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const out = (await res.json()) as number[] | number[][]
    // Sentence models return the pooled vector; some deployments wrap it in one more array.
    return normalize((Array.isArray(out[0]) ? out[0] : out) as number[])
  }
}

let extractor: Promise<FeatureExtractionPipeline> | undefined

async function embedLocal(input: string): Promise<number[]> {
  // Imported lazily: the library alone costs ~230 MB of memory, which the deploy never pays.
  extractor ??= import('@huggingface/transformers').then(({ pipeline }) =>
    pipeline('feature-extraction', 'Xenova/multilingual-e5-small', { dtype: 'q8' }),
  )
  const out = await (await extractor)(input, { pooling: 'mean', normalize: true })
  return Array.from(out.data as Float32Array)
}

function normalize(v: number[]): number[] {
  const n = Math.hypot(...v) || 1
  return v.map((x) => x / n)
}
