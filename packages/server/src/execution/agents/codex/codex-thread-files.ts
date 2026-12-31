import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import type { ThreadFile } from '../../../sync/sessions/session-archive-writer'

export function codexThreadFiles(rolloutPath: string | null | undefined): ThreadFile[] {
  if (!rolloutPath) return []
  const segments = rolloutPath.split(/[\\/]/)
  const sessionsAt = segments.lastIndexOf('sessions')
  const relativePath = sessionsAt === -1 ? basename(rolloutPath) : segments.slice(sessionsAt).join('/')
  // Codex compresses the rollout of an idle thread and still reports the original path.
  const packed = `${rolloutPath}.zst`
  if (!existsSync(rolloutPath) && existsSync(packed)) return [{ key: 'rollout', relativePath, path: packed, zstd: true }]
  return [{ key: 'rollout', relativePath, path: rolloutPath }]
}
