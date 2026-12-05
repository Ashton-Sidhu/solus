import { existsSync } from 'node:fs'
import { join } from 'node:path'

export type MigrationSchema = 'sqlite' | 'postgres' | 'metrics'

export function migrationsFolder(schema: MigrationSchema): string {
  const candidates = [
    join(__dirname, 'drizzle'),
    join(__dirname, '..', 'drizzle'),
    join(__dirname, '..', '..', 'drizzle'),
  ]
  for (const candidate of candidates) {
    const folder = join(candidate, schema)
    if (existsSync(join(folder, 'meta', '_journal.json'))) return folder
  }
  throw new Error(`No ${schema} migrations found beside ${__dirname}.`)
}
