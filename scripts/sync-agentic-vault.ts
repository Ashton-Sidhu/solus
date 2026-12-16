import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const [checkout, developmentProject] = process.argv.slice(2)
if (!checkout) throw new Error('Give the Agentic Vault checkout and an optional development project ID.')
const root = resolve(import.meta.dirname, '..')
const source = resolve(checkout)
const sdk = join(source, 'integrations', 'node')
const manifest = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8'))
if (manifest.name !== '@agentic-vault/node') throw new Error('Invalid Agentic Vault SDK')
const vendor = join(root, 'packages', 'server', 'vendor', 'agentic-vault')
const native = join(root, 'native', 'agentic-vault')
const stage = join(root, 'build', 'agentic-vault')
const bin = join(stage, process.platform + '-' + process.arch)
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim()
const paths = execFileSync('git', ['ls-tree', '-r', '--name-only', revision], { cwd: source, encoding: 'utf8' }).split('\n')
const files = paths.filter(file => ['Makefile', 'go.sum', 'go.mod', 'transport/Cargo.toml', 'transport/Cargo.lock', 'transport/src/main.rs'].includes(file) ||
  (/^((broker|cmd\/av|internal\/(processlock|provider)|profile|syncengine)\/)?[\w.-]+\.go$/.test(file) && !file.endsWith('_test.go')))
mkdirSync(vendor, { recursive: true })
mkdirSync(bin, { recursive: true })
mkdirSync(native, { recursive: true })
for (const file of readdirSync(native, { recursive: true, withFileTypes: true })) {
  const full = join(file.parentPath, file.name)
  if (file.isFile() && !files.some(path => join(native, path) === full) && /\.(go|rs)$/.test(file.name)) {
    throw new Error('Review obsolete vault source before syncing: ' + full)
  }
}
for (const file of files) {
  const output = join(native, file)
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, execFileSync('git', ['show', revision + ':' + file], { cwd: source }))
}
writeFileSync(join(native, 'REVISION'), revision + '\n')
for (const file of ['index.ts', 'client.ts', 'items.ts', 'manager.ts', 'mcp.ts']) {
  writeFileSync(join(vendor, file), execFileSync('git', ['show', revision + ':integrations/node/' + file], { cwd: source }))
}
for (const name of ['av', 'av-iroh']) copyFileSync(join(source, 'bin', developmentProject ? '' : 'release', name), join(bin, name))
writeFileSync(join(stage, 'project'), developmentProject ?? '', { mode: 0o600 })
