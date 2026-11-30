import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ANTIGRAVITY_APP_DATA_DIR } from './antigravity-auth'
import { managedPath } from './antigravity-turn-outcome'

/**
 * agy's own files of one session (docs/plans/continue-on-another-host.md,
 * "Phase 0 results"): `antigravity-acp/conversations/<id>.db` and
 * `antigravity-acp/brain/<id>/`. Another profile with these files resumes the
 * session with `session/resume`, in another folder.
 */

const SESSION_ID = /^[\w-]+$/
const DATABASE_PATH = new RegExp(`^${ANTIGRAVITY_APP_DATA_DIR}/conversations/([\\w-]+)\\.db$`)

/**
 * Copy the files of a session in `profile` into `outDir`, and answer them by
 * their path under the profile. The database is a consistent copy
 * (`VACUUM INTO`), read while agy can hold the session open. A profile without
 * the session gives none. `outDir` is replaced in one rename.
 */
export async function exportAntigravitySession(profile: string, agentSessionId: string, outDir: string): Promise<Array<{ relativePath: string; path: string }>> {
  if (!SESSION_ID.test(agentSessionId)) return []
  const database = managedPath(profile, [ANTIGRAVITY_APP_DATA_DIR, 'conversations', `${agentSessionId}.db`], 'file')
  if (!database) return []
  const staging = `${outDir}.${randomUUID()}`
  try {
    const databaseRelative = `${ANTIGRAVITY_APP_DATA_DIR}/conversations/${agentSessionId}.db`
    await mkdir(join(staging, dirname(databaseRelative)), { recursive: true, mode: 0o700 })
    const source = new DatabaseSync(database.path, { readOnly: true })
    try {
      source.exec(`VACUUM INTO '${join(staging, databaseRelative).replaceAll("'", "''")}'`)
    } finally {
      source.close()
    }
    const files = [databaseRelative]
    const brain = managedPath(profile, [ANTIGRAVITY_APP_DATA_DIR, 'brain', agentSessionId], 'directory')
    if (brain) {
      for (const path of await filesUnder(brain.path)) {
        const relativePath = `${ANTIGRAVITY_APP_DATA_DIR}/brain/${agentSessionId}/${relative(brain.path, path).split(sep).join('/')}`
        await mkdir(join(staging, dirname(relativePath)), { recursive: true, mode: 0o700 })
        await copyFile(path, join(staging, relativePath))
        files.push(relativePath)
      }
    }
    await rm(outDir, { recursive: true, force: true })
    await mkdir(dirname(outDir), { recursive: true, mode: 0o700 })
    await rename(staging, outDir)
    return files.map((relativePath) => ({ relativePath, path: join(outDir, ...relativePath.split('/')) }))
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

/** The session that an exported file belongs to: the database names it. */
export function antigravitySessionOfFile(relativePath: string): string | null {
  return DATABASE_PATH.exec(relativePath)?.[1] ?? null
}

/** Each regular file under `root`; a link is left out. */
async function filesUnder(root: string): Promise<string[]> {
  const files: string[] = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) files.push(...await filesUnder(path))
    else if (entry.isFile()) files.push(path)
  }
  return files
}
