import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { dataDir, isPackagedRuntime } from '../../../platform/paths'
import { platformServices } from '../../../platform/services'
import { createLogger } from '../../../logger'
import { ReplayBackend } from './replay-backend'
import { loadReplayScenarios } from './replay-scenario'

const log = createLogger('ReplayBackend', 'replay-gate.ts')

const SCENARIOS_FROM_REPO_ROOT = 'packages/server/src/execution/agents/replay/scenarios'

export interface ReplayGateFacts {
  packaged: boolean
  electronFromSource: boolean
  dataDir: string
  liveDataDir: string
  hasScenarios: boolean
}

export function replayBackendAllowed(facts: ReplayGateFacts): boolean {
  if (facts.packaged || !facts.hasScenarios) return false
  if (facts.electronFromSource) return true
  return resolve(facts.dataDir) !== resolve(facts.liveDataDir)
}

export function replayScenarioDirectory(): string | null {
  const roots = [platformServices().appInfo?.appPath, process.cwd()]
  for (const root of roots) {
    if (!root) continue
    const directory = join(root, SCENARIOS_FROM_REPO_ROOT)
    if (existsSync(directory)) return directory
  }
  return null
}

export function currentReplayGateFacts(scenarioDirectory: string | null): ReplayGateFacts {
  const appInfo = platformServices().appInfo
  return {
    packaged: isPackagedRuntime(),
    electronFromSource: !!appInfo && !appInfo.isPackaged,
    dataDir: dataDir(),
    liveDataDir: join(homedir(), '.solus'),
    hasScenarios: scenarioDirectory !== null,
  }
}

export function createReplayBackend(): ReplayBackend | null {
  const scenarioDirectory = replayScenarioDirectory()
  const facts = currentReplayGateFacts(scenarioDirectory)
  if (!scenarioDirectory || !replayBackendAllowed(facts)) return null
  try {
    const backend = new ReplayBackend({ scenarios: loadReplayScenarios(scenarioDirectory), historyDirectory: join(dataDir(), 'replay-sessions') })
    log.info('replay_backend_registered', { scenarioDirectory, scenarios: backend.metadata.models.length })
    return backend
  } catch (error) {
    log.error('replay_backend_failed', { scenarioDirectory, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}
