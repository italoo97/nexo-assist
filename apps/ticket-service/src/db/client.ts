import { mkdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { sql } from 'drizzle-orm'
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres'
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { drizzle as drizzleLite } from 'drizzle-orm/pglite'
import { migrate as migrateLite } from 'drizzle-orm/pglite/migrator'
import * as schema from './schema'

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

const migrationsFolder = new URL('../../drizzle', import.meta.url).pathname

/**
 * Real Postgres when DATABASE_URL is set (deploy), embedded PGlite otherwise (dev/tests).
 * `dataDir: undefined` keeps PGlite in memory, which is what the tests use.
 */
export async function openDb(opts: {
  url?: string | undefined
  dataDir?: string | undefined
}): Promise<Db> {
  if (opts.url) {
    const db = drizzlePg(opts.url, { schema })
    await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector`)
    await migratePg(db, { migrationsFolder })
    return db as unknown as Db
  }
  if (opts.dataDir) mkdirSync(opts.dataDir, { recursive: true })
  const client = new PGlite({
    ...(opts.dataDir ? { dataDir: opts.dataDir } : {}),
    extensions: { vector },
  })
  const db = drizzleLite(client, { schema })
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector`)
  await migrateLite(db, { migrationsFolder })
  return db as unknown as Db
}
