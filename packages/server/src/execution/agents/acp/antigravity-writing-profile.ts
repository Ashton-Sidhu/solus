import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { SPAN_SERVICES } from '../../../data/insights/registries'
import { createLogger } from '../../../logger'
import { solusDir } from '../../../platform/paths'
import type { AgentRunRequest } from '../agent-runner'
import { ANTIGRAVITY_ADC_FILE, ANTIGRAVITY_APP_DATA_DIR, hostAntigravityProfile, prepareAntigravityProfile, type AntigravityAuth } from './antigravity-auth'

const log = createLogger('AntigravityWritingProfile', 'antigravity-writing-profile.ts')

const MAX_CONFIG_BYTES = 256 * 1024
const KEPT_RECORDS_MS = 60 * 60_000
const RECORD_AREAS = ['conversations', 'brain', 'annotations', 'log'] as const
const WRITING_SERVICES = new Set<string>([SPAN_SERVICES.textGeneration, SPAN_SERVICES.insights])
const configSchema = z.object({ mcpServers: z.record(z.string(), z.looseObject({ disabled: z.boolean().optional() })).optional() })

export function isAntigravityWritingRun(request: Partial<Pick<AgentRunRequest, 'persistence' | 'service' | 'bare'>>): boolean {
  return request.persistence === 'ephemeral' && (request.bare !== undefined || (request.service !== undefined && WRITING_SERVICES.has(request.service)))
}

export function writingProfileFits(profile: string, auth: AntigravityAuth): boolean {
  if (auth.method === 'gemini-api-key') return !!auth.apiKey
  if (auth.method === 'agent-platform') return !!auth.apiKey || existsSync(join(profile, ANTIGRAVITY_ADC_FILE))
  return false
}

export function antigravityWritingProfile(profile: string, auth: AntigravityAuth): string | null {
  if (!writingProfileFits(profile, auth)) return null
  const helper = join(solusDir(), 'agents', 'agy', 'writing', createHash('sha256').update(resolve(profile)).digest('hex').slice(0, 16))
  try {
    prepareAntigravityProfile(helper, auth)
    mkdirSync(join(helper, 'config'), { recursive: true, mode: 0o700 })
    writeFileSync(join(helper, 'config', 'mcp_config.json'), '{"mcpServers":{}}\n', { mode: 0o600 })
    removeOldRecords(join(helper, ANTIGRAVITY_APP_DATA_DIR))
    return helper
  } catch (error) {
    log.warn('antigravity_writing_profile_failed', { error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

function removeOldRecords(appData: string): void {
  const cutoff = Date.now() - KEPT_RECORDS_MS
  for (const area of RECORD_AREAS) {
    const folder = join(appData, area)
    if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) continue
    for (const name of readdirSync(folder)) {
      const entry = join(folder, name)
      const info = lstatSync(entry, { throwIfNoEntry: false })
      if (info && info.mtimeMs < cutoff) rmSync(entry, { recursive: !info.isSymbolicLink(), force: true })
    }
  }
}

export function antigravityProfileListsMcpServers(profile: string): boolean {
  const configs = [join(profile, 'config', 'mcp_config.json')]
  if (resolve(profile) === resolve(hostAntigravityProfile())) configs.push(join(homedir(), '.gemini', 'config', 'mcp_config.json'))
  return configs.some(listsServers)
}

function listsServers(path: string): boolean {
  try {
    const info = statSync(path, { throwIfNoEntry: false })
    if (!info) return false
    if (!info.isFile() || info.size > MAX_CONFIG_BYTES) return true
    const text = readFileSync(path, 'utf8').trim()
    if (!text) return false
    const config = configSchema.safeParse(JSON.parse(text))
    return !config.success || Object.values(config.data.mcpServers ?? {}).some((server) => server.disabled !== true)
  } catch {
    return true
  }
}
