import { basename } from 'node:path'
import type { ThreadFile } from '../../../sync/sessions/session-archive-writer'

export function codexThreadFiles(rolloutPath: string | null | undefined): ThreadFile[] {
  if (!rolloutPath) return []
  const segments = rolloutPath.split(/[\\/]/)
  const sessionsAt = segments.lastIndexOf('sessions')
  const relativePath = sessionsAt === -1 ? basename(rolloutPath) : segments.slice(sessionsAt).join('/')
  return [{ key: 'rollout', relativePath, path: rolloutPath }]
}
