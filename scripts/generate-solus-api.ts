import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cloudApiOpenApi } from '../packages/contracts/src/cloud-api/openapi'
import { solusApiOpenApi } from '../packages/contracts/src/solus-api/openapi'

const documents = { 'openapi.json': solusApiOpenApi(), 'cloud-openapi.json': cloudApiOpenApi() }
for (const [name, document] of Object.entries(documents)) {
  const path = resolve(import.meta.dir, '../docs/api', name)
  const content = JSON.stringify(document, null, 2) + '\n'
  if (!process.argv.includes('--check')) writeFileSync(path, content)
  else if (readFileSync(path, 'utf8') !== content) throw new Error(`docs/api/${name} is stale. Run bun run api:generate.`)
}
