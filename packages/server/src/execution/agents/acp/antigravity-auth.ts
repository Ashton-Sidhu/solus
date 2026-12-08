/**
 * How an Antigravity profile signs in (docs/plans/antigravity-provider.md §7).
 *
 * The environment rules and the profile settings port T3 Code (`pingdotgg/t3code`
 * commit b8ef0600, `apps/server/src/provider/antigravityAuthSupport.ts`):
 *
 *   MIT License. Copyright (c) 2026 T3 Tools Inc.
 *   Permission is hereby granted, free of charge, to any person obtaining a copy
 *   of this software and associated documentation files (the "Software"), to deal
 *   in the Software without restriction, including without limitation the rights
 *   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 *   copies of the Software, and to permit persons to whom the Software is
 *   furnished to do so, subject to the following conditions: The above copyright
 *   notice and this permission notice shall be included in all copies or
 *   substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
 *   WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { solusDir } from '../../../platform/paths'
import type { ProcessUser } from '../../../cli-env'
import { applyMemberFiles } from '../../seats/member-files'

export const ANTIGRAVITY_APP_DATA_DIR = 'antigravity-acp'
export const ANTIGRAVITY_TOKEN_FILE = join(ANTIGRAVITY_APP_DATA_DIR, 'acp_token.json')
export const ANTIGRAVITY_OAUTH_TOKEN_FILE = join(ANTIGRAVITY_APP_DATA_DIR, 'antigravity-oauth-token')
export const ANTIGRAVITY_SIGN_IN_FILE = 'solus-sign-in.json'
export const ANTIGRAVITY_ADC_FILE = 'solus-application-default-credentials.json'

export const ANTIGRAVITY_AUTH_METHODS = ['oauth-personal', 'oauth-business', 'gemini-api-key', 'agent-platform'] as const
export type AntigravityAuthMethod = (typeof ANTIGRAVITY_AUTH_METHODS)[number]

const signInRecordSchema = z.object({
  method: z.enum(ANTIGRAVITY_AUTH_METHODS),
  apiKey: z.string().min(1).optional(),
  gcpProject: z.string().min(1).optional(),
  gcpLocation: z.string().min(1).optional(),
  verifiedAt: z.number().optional(),
})
export type AntigravityAuth = z.infer<typeof signInRecordSchema>

export function hostAntigravityProfile(): string {
  return join(solusDir(), 'agents', 'agy', 'profile')
}

export function antigravityAuthOf(profile: string): AntigravityAuth {
  try {
    const record = signInRecordSchema.safeParse(JSON.parse(readFileSync(join(profile, ANTIGRAVITY_SIGN_IN_FILE), 'utf8')))
    if (record.success) return record.data
  } catch {
  }
  return { method: 'oauth-personal' }
}

export function antigravitySignInRecord(auth: AntigravityAuth): string {
  return `${JSON.stringify(signInRecordSchema.parse(auth))}\n`
}

export function antigravitySignedIn(profile: string, auth = antigravityAuthOf(profile)): boolean {
  switch (auth.method) {
    case 'oauth-personal':
    case 'oauth-business': return auth.verifiedAt !== undefined || existsSync(join(profile, ANTIGRAVITY_TOKEN_FILE))
    case 'gemini-api-key': return !!auth.apiKey
    case 'agent-platform': return !!auth.apiKey || existsSync(join(profile, ANTIGRAVITY_ADC_FILE))
  }
}


export function antigravityFileToken(profile: string): string | null {
  const file = join(profile, ANTIGRAVITY_OAUTH_TOKEN_FILE)
  return existsSync(file) ? file : null
}


const REMOVED_ENVIRONMENT = new Set([
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_CLOUD_PROJECT',
  'GOOGLE_CLOUD_LOCATION',
  'GOOGLE_CLOUD_QUOTA_PROJECT',
  'GOOGLE_GENAI_USE_VERTEXAI',
  'GCLOUD_PROJECT',
  'CLOUDSDK_CORE_PROJECT',
  'AGY_ACP_CCPA_PROJECT',
  'AGY_ACP_ENABLE_OAUTH',
  'GEMINI_HOME',
  'AGY_ACP_FORCE_FILE_STORAGE',
  'AGY_CLI_DISABLE_AUTO_UPDATE',
  'BROWSER',
  'PYTHONUNBUFFERED',
  'ELECTRON_RUN_AS_NODE',
  'CHROME_CRASHPAD_PIPE_NAME',
])

export function antigravityEnvironment(base: NodeJS.ProcessEnv, profile: string, auth: AntigravityAuth): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(base)) {
    if (!REMOVED_ENVIRONMENT.has(name.toUpperCase())) env[name] = value
  }
  if (auth.method === 'gemini-api-key' && auth.apiKey) env.GEMINI_API_KEY = auth.apiKey
  if (auth.method === 'agent-platform') {
    if (auth.apiKey) env.GOOGLE_API_KEY = auth.apiKey
    else if (existsSync(join(profile, ANTIGRAVITY_ADC_FILE))) env.GOOGLE_APPLICATION_CREDENTIALS = join(profile, ANTIGRAVITY_ADC_FILE)
  }
  if (auth.method === 'oauth-personal') env.SSH_CONNECTION = base.SSH_CONNECTION || '127.0.0.1 0 127.0.0.1 0'
  env.GEMINI_HOME = profile
  env.AGY_ACP_FORCE_FILE_STORAGE = '1'
  env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true'
  env.PYTHONUNBUFFERED = '1'
  delete env.DISPLAY
  delete env.WAYLAND_DISPLAY
  return env
}

interface AntigravitySettings {
  auth: { type: AntigravityAuthMethod }
  gcp?: { project?: string; location?: string }
}

export function prepareAntigravityProfile(profile: string, auth: Pick<AntigravityAuth, 'method' | 'gcpProject' | 'gcpLocation'>, user: ProcessUser | null = null): void {
  const appData = join(profile, ANTIGRAVITY_APP_DATA_DIR)
  const settings: AntigravitySettings = { auth: { type: auth.method } }
  if (auth.gcpProject || auth.gcpLocation) {
    settings.gcp = {}
    if (auth.gcpProject) settings.gcp.project = auth.gcpProject
    if (auth.gcpLocation) settings.gcp.location = auth.gcpLocation
  }
  const content = `${JSON.stringify(settings)}\n`
  if (user) {
    applyMemberFiles(user, [{ kind: 'folder', path: appData, mode: 0o700 }, { kind: 'write', path: join(appData, 'settings.json'), content, mode: 0o600 }])
    return
  }
  if (!existsSync(appData)) mkdirSync(appData, { recursive: true, mode: 0o700 })
  chmodSync(profile, 0o700)
  writeFileSync(join(appData, 'settings.json'), content, { mode: 0o600 })
}
