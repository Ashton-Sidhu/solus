import { z } from 'zod'
import { createLogger } from '../../../logger'
import { resolveHomePath } from '../../../platform/paths'
import type { CodexAppServerClient } from './codex-agent'
import { isCodexRelease } from './codex-utils'

const log = createLogger('CodexBackgroundCompaction', 'codex-background-compaction.ts')

const CODEX_BACKGROUND_COMPACTION_PERCENT = 85

const userThresholdSchema = z.object({ async_compaction: z.object({ model_async_compact_threshold_percent: z.number() }) })

type CodexAsyncCompaction = boolean | { enabled: true; model_async_compact_threshold_percent?: number }

export async function codexAsyncCompaction(client: Pick<CodexAppServerClient, 'request' | 'version'>, cwd: string, isOff: boolean): Promise<CodexAsyncCompaction> {
  if (isOff) return false
  let config
  try {
    config = (await client.request('config/read', { cwd: resolveHomePath(cwd) })).config
  } catch (error) {
    log.warn('codex_compaction_config_read_failed', { error: error instanceof Error ? error.message : String(error) })
    return true
  }
  if (!isCodexRelease(client.version, 163)) return true
  if (userThresholdSchema.safeParse(config.features).success) return { enabled: true }
  if (config.model_auto_compact_token_limit != null) return true
  return { enabled: true, model_async_compact_threshold_percent: CODEX_BACKGROUND_COMPACTION_PERCENT }
}
