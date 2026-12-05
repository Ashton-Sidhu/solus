import { existsSync, readdirSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

const APP_DIRECTORIES = [
  '/Applications',
  join(homedir(), 'Applications'),
  '/Applications/Utilities',
  '/System/Applications',
  '/System/Applications/Utilities',
]

export function findAppBundle(bundleName: string, directories: readonly string[] = APP_DIRECTORIES): string | null {
  if (process.platform !== 'darwin') return null
  for (const directory of directories) {
    const path = join(directory, bundleName)
    if (existsSync(path)) return path
  }
  const prefix = `${bundleName.slice(0, -'.app'.length)} `
  for (const directory of directories) {
    let names: string[]
    try {
      names = readdirSync(directory)
    } catch {
      continue
    }
    const variants = names.filter((name) => name.startsWith(prefix) && name.endsWith('.app'))
    if (variants.length === 0) continue
    variants.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    return join(directory, variants[0])
  }
  return null
}
