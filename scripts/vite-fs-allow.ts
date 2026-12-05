import { existsSync } from 'fs'
import { dirname, join } from 'path'

export function devServeRoots(projectRoot: string): string[] {
  const roots = [projectRoot]
  for (let dir = projectRoot; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules')
    if (dir !== projectRoot && existsSync(candidate)) roots.push(candidate)
    if (dirname(dir) === dir) break
  }
  return roots
}
