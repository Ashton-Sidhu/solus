import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { mkdirSync, copyFileSync, readFileSync } from 'node:fs'

const root = resolve(import.meta.dirname, '..')
const source = join(root, 'native', 'agentic-vault')

export function buildAgenticVault(platform: string, arch: string) {
  if (platform === 'win32') return null
  if (!['darwin', 'linux'].includes(platform) || platform !== process.platform || arch !== process.arch) {
    throw new Error('Build Agentic Vault on the target platform and architecture.')
  }
  const stage = join(root, 'build', 'agentic-vault', 'release')
  const output = join(stage, platform + '-' + arch)
  if (process.env.SOLUS_VAULT_PREPARED !== 'true') {
    mkdirSync(output, { recursive: true })
    execFileSync('make', ['release', 'OUT=' + output, 'CARGO_TARGET_DIR=' + join(stage, 'target')], { cwd: source, stdio: 'inherit' })
    copyFileSync(join(source, 'REVISION'), join(output, 'REVISION'))
  }
  if (!readFileSync(join(output, 'REVISION')).equals(readFileSync(join(source, 'REVISION')))) {
    throw new Error('Staged Agentic Vault has the wrong revision.')
  }
  const version = (name: string) => execFileSync(join(output, name), ['--version'], { encoding: 'utf8', timeout: 10000 }).trim()
  if (version('av') !== 'agentic-vault/2 agent/1' || !/^av-iroh\/\S+ agentic-vault\/sync\/2$/.test(version('av-iroh'))) {
    throw new Error('Incompatible Agentic Vault binaries.')
  }
  return output
}

if (import.meta.main) buildAgenticVault(process.platform, process.argv[2] ?? process.arch)
