



import { spawnSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const serverDir = resolve(import.meta.dir, '..', 'packages', 'server')
const SCHEMAS = ['sqlite', 'postgres', 'metrics'] as const

const nameIndex = process.argv.indexOf('--name')
const name = nameIndex === -1 ? undefined : process.argv[nameIndex + 1]
if (!name || !/^[a-z0-9_-]+$/.test(name)) {
  console.error('Name the migration: bun run db:generate --name <name>, for example --name app_run_versions.')
  process.exit(1)
}

for (const schema of SCHEMAS) {
  const result = spawnSync('bunx', ['drizzle-kit', 'generate', '--config', `drizzle.${schema}.config.ts`, '--name', name], {
    cwd: serverDir,
    stdio: 'inherit',
  })
  if (result.status !== 0) process.exit(result.status ?? 1)

  // drizzle-kit compares the schema only with the newest snapshot.
  const metaDir = join(serverDir, 'drizzle', schema, 'meta')
  const snapshots = readdirSync(metaDir).filter((file) => file.endsWith('_snapshot.json')).sort()
  for (const superseded of snapshots.slice(0, -1)) rmSync(join(metaDir, superseded))
}
console.log(`Review each new file in ${join(serverDir, 'drizzle')}: a migration runs once on every database that exists.`)
