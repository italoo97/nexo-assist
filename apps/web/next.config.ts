import { resolve } from 'node:path'
import type { NextConfig } from 'next'

// One .env at the repo root serves every app.
try {
  process.loadEnvFile(resolve(import.meta.dirname, '../../.env'))
} catch {}

const config: NextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@nexo/agent', '@nexo/domain', '@nexo/ticket-client'],
  // Native / WASM packages stay in node_modules instead of being bundled.
  serverExternalPackages: ['@electric-sql/pglite', '@mastra/core', 'pg'],
  turbopack: { root: resolve(import.meta.dirname, '../..') },
  output: 'standalone',
  agentRules: false,
  outputFileTracingRoot: resolve(import.meta.dirname, '../..'),
}

export default config
