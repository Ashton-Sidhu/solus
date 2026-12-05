import { existsSync } from 'node:fs'
import { join } from 'node:path'

export function isManagedVersion(installDir: string): boolean {
  const hasNode = existsSync(join(installDir, 'bin', 'node')) || existsSync(join(installDir, 'bin', 'node.exe'))
  return hasNode && ['libexec/server/standalone.js', 'libexec/cli/solus.js'].every((file) => existsSync(join(installDir, file)))
}

