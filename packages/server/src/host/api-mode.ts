import { createLogger } from '../logger'

const log = createLogger('main', 'api-mode')


export interface ApiModeConfig {
  issuer: string
  jwksUrl: string
}

interface ApiModeEnv {
  SOLUS_API?: string
  SOLUS_CLOUD_ISSUER?: string
  SOLUS_CLOUD_JWKS_URL?: string
  DATABASE_URL?: string
  SOLUS_DB?: string
}

let workspace: boolean | undefined
let config: ApiModeConfig | undefined

export function isApiMode(env: ApiModeEnv = process.env): boolean {
  if (workspace === undefined) workspace = env.SOLUS_API === '1'
  return workspace
}

function readApiModeConfig(env: ApiModeEnv): ApiModeConfig {
  const issuer = env.SOLUS_CLOUD_ISSUER?.trim()
  const jwksUrl = env.SOLUS_CLOUD_JWKS_URL?.trim()
  if (!issuer || !jwksUrl) throw new Error('API mode needs SOLUS_CLOUD_ISSUER and SOLUS_CLOUD_JWKS_URL.')
  return { issuer, jwksUrl }
}

export function apiModeConfig(): ApiModeConfig {
  if (config) return config
  if (!isApiMode()) throw new Error('Not in API mode.')
  config = readApiModeConfig(process.env)
  return config
}

export function applyApiMode(env: ApiModeEnv = process.env): void {
  if (env.SOLUS_API !== '1') return
  const { issuer } = readApiModeConfig(env)
  if (!env.DATABASE_URL?.trim() && env.SOLUS_DB?.trim().toLowerCase() !== 'sqlite') {
    throw new Error('API mode needs DATABASE_URL (or an explicit SOLUS_DB=sqlite for a test).')
  }
  log.info('api_mode_applied', { issuer, engine: env.DATABASE_URL?.trim() ? 'postgres' : 'sqlite' })
}

export function resetApiModeForTests(): void {
  workspace = undefined
  config = undefined
}
