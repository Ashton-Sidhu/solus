import { join } from 'node:path'
import { solusDir } from '../platform/paths'

export type DatabaseEngine =
  | { kind: 'sqlite'; path: string }
  | { kind: 'postgres'; url: string }

export interface EngineEnv {
  SOLUS_DB?: string
  DATABASE_URL?: string
}

export function resolveEngine(env: EngineEnv = process.env): DatabaseEngine {
  const choice = env.SOLUS_DB?.trim().toLowerCase()
  if (choice && choice !== 'sqlite' && choice !== 'postgres') {
    throw new Error(`SOLUS_DB must be "sqlite" or "postgres", not "${env.SOLUS_DB}".`)
  }
  const url = env.DATABASE_URL?.trim()
  if (choice === 'postgres' || (!choice && url)) {
    if (!url) throw new Error('SOLUS_DB=postgres needs DATABASE_URL.')
    return { kind: 'postgres', url }
  }
  return { kind: 'sqlite', path: join(solusDir(), 'solus.db') }
}
