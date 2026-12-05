import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createLogger } from '../logger'
import { dataDir } from '../platform/paths'

const log = createLogger('review', 'review-store.ts')

const REVIEW_DIR = '.solus'

export function artifactPath(repoRoot: string, subdir: string, key: string): string {
  return join(repoRoot, REVIEW_DIR, subdir, `${key}.json`)
}

export function reviewGuidePath(
  repoRoot: string,
  key: string,
  root = join(dataDir(), 'review-guides'),
): string {
  const repositoryKey = createHash('sha256').update(repoRoot).digest('hex')
  return join(root, repositoryKey, `${key}.json`)
}

export async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return null
  }
}

export async function writeJsonAtomic(path: string, data: Parameters<typeof JSON.stringify>[0], label: string, canCommit?: () => boolean): Promise<boolean> {
  try {
    const dir = dirname(path)
    if (!existsSync(dir)) await mkdir(dir, { recursive: true })
    const tmp = `${path}.${randomUUID()}.tmp`
    await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
    if (canCommit && !canCommit()) {
      await unlink(tmp)
      return false
    }
    await rename(tmp, path)
    return true
  } catch (err) {
    log.error('review_artifact_write_failed', { label, error: String(err) })
    return false
  }
}
