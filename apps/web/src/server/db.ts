import 'server-only'
import { mkdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres'
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { drizzle as drizzleLite } from 'drizzle-orm/pglite'
import { migrate as migrateLite } from 'drizzle-orm/pglite/migrator'
import * as schema from './schema'

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

const migrationsFolder = `${process.cwd()}/drizzle`

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL
  if (url) {
    const db = drizzlePg(url, { schema })
    await migratePg(db, { migrationsFolder, migrationsTable: '__web_migrations' })
    return db as unknown as Db
  }
  const dataDir = process.env.WEB_PGLITE_DIR ?? './data/web'
  mkdirSync(dataDir, { recursive: true })
  const db = drizzleLite(new PGlite({ dataDir }), { schema })
  await migrateLite(db, { migrationsFolder, migrationsTable: '__web_migrations' })
  return db as unknown as Db
}

// One instance per process, surviving Next's hot reloads (PGlite allows a single opener).
const g = globalThis as unknown as { __nexoDb?: Promise<Db> }
export const getDb = () => {
  g.__nexoDb ??= open()
  return g.__nexoDb
}
