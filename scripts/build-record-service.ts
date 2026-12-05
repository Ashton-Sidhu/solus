import { cpSync, mkdirSync, rmSync } from 'fs'
import { join, resolve } from 'path'
import { bundleServerEntry } from './package-server'


const repoRoot = resolve(import.meta.dir, '..')

function outdirOf(argv: string[]): string {
  const index = argv.indexOf('--outdir')
  const value = index >= 0 ? argv[index + 1] : undefined
  if (!value) throw new Error('Usage: bun scripts/build-record-service.ts --outdir <dir>')
  return resolve(value)
}

async function main(): Promise<void> {
  const outdir = outdirOf(process.argv.slice(2))
  mkdirSync(outdir, { recursive: true })
  rmSync(join(outdir, 'drizzle'), { recursive: true, force: true })
  await bundleServerEntry(join(repoRoot, 'packages', 'server', 'src', 'boot-solus-api.ts'), join(outdir, 'record-service.cjs'))
  cpSync(join(repoRoot, 'packages', 'server', 'drizzle'), join(outdir, 'drizzle'), { recursive: true })
  console.log(`Record service at ${outdir}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
