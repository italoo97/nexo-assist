import { type FeatureExtractionPipeline, pipeline } from '@huggingface/transformers'

export type Embed = (text: string, kind: 'query' | 'passage') => Promise<number[]>

// intfloat/multilingual-e5-small, in its ONNX export (transformers.js runs ONNX, not PyTorch weights).
// Local: no API key, no per-call cost, good Portuguese coverage. Downloaded once (~120 MB).
const MODEL = 'Xenova/multilingual-e5-small'
let extractor: Promise<FeatureExtractionPipeline> | undefined

export const embed: Embed = async (text, kind) => {
  extractor ??= pipeline('feature-extraction', MODEL, { dtype: 'q8' })
  // e5 models expect these prefixes to separate questions from documents.
  const out = await (await extractor)(`${kind}: ${text}`, { pooling: 'mean', normalize: true })
  return Array.from(out.data as Float32Array)
}
