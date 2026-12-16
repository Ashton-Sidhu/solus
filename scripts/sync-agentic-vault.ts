import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [checkout, developmentProject] = process.argv.slice(2)
if (!checkout) throw new Error('Give the Agentic Vault checkout and an optional development project ID.')
const root = resolve(import.meta.dir, '..')
const sdk = resolve(checkout, 'integrations', 'node')
const manifest = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8'))
if (manifest.name !== '@agentic-vault/node') throw new Error('Invalid Agentic Vault SDK')
const vendor = join(root, 'packages', 'server', 'vendor', 'agentic-vault')
const stage = join(root, 'build', 'agentic-vault')
const bin = join(stage, process.platform + '-' + process.arch)
mkdirSync(vendor, { recursive: true })
mkdirSync(bin, { recursive: true })
for (const file of ['index.ts', 'client.ts', 'items.ts', 'manager.ts', 'mcp.ts']) copyFileSync(join(sdk, file), join(vendor, file))
for (const name of ['av', 'av-iroh']) copyFileSync(resolve(checkout, 'bin', name), join(bin, name))
writeFileSync(join(stage, 'project'), developmentProject ?? '', { mode: 0o600 })
