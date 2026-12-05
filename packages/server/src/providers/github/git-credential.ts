import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { z } from 'zod'
import { findOnPath, getCliPath } from '../../cli-env'
import { readHostCredential } from '../../connection-credentials/connection-credentials'
import { githubCredentials, githubStoredTokenSchema } from './credentials'


export const GITHUB_CREDENTIAL_KEY = 'credential.https://github.com.helper'

function resolveSolusCli(): string | null {
  return findOnPath('solus', getCliPath())
}

let serverEntry: { runtime: string; entry: string } | null = null

export function useServerEntry(entry: { runtime: string; entry: string } | null): void {
  serverEntry = entry
}

function shellArgument(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function solusGitHelper(flags: string[]): string | null {
  const command = serverEntry ? [serverEntry.runtime, serverEntry.entry] : [resolveSolusCli()]
  if (command.some((part) => !part)) return null
  return `!${[...command.map((part) => shellArgument(part!)), 'git-credential', ...flags.map(shellArgument)].join(' ')}`
}

export const MEMBER_GITHUB_FILE = ['.config', 'solus', 'github.json'] as const

const memberGithubSchema = z.object({ token: z.string().min(1), login: z.string() })

function memberHomeToken(): string | null {
  try {
    return memberGithubSchema.parse(JSON.parse(readFileSync(join(homedir(), ...MEMBER_GITHUB_FILE), 'utf8'))).token
  } catch {
    return null
  }
}

export type GitCredentialSource =
  | { kind: 'host' }
  | { kind: 'delegation'; deviceId: string }
  | { kind: 'member-home' }

const SUPPORTED_HOST = 'github.com'
const TOKEN_USERNAME = 'x-access-token'

export type GitCredentialAction = 'get' | 'store' | 'erase'

export function coerceGitCredentialAction(value: string | undefined): GitCredentialAction {
  if (value === 'get' || value === 'store' || value === 'erase') return value
  throw new Error('Unknown git-credential action. Expected: get, store or erase.')
}

export interface GitCredentialRequest {
  protocol?: string
  host?: string
}

function parseCredentialRequest(input: string): GitCredentialRequest {
  const fields: GitCredentialRequest = {}
  for (const line of input.split('\n')) {
    if (!line.trim()) continue
    const separator = line.indexOf('=')
    if (separator <= 0) continue
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    if (key === 'protocol') fields.protocol = value
    if (key === 'host') fields.host = value
  }
  return fields
}

export function credentialFor(
  fields: GitCredentialRequest,
  token: string | null,
): { username: string; password: string } | null {
  if (!token) return null
  if (fields.protocol && fields.protocol !== 'https') return null
  if (fields.host && fields.host !== SUPPORTED_HOST) return null
  return { username: TOKEN_USERNAME, password: token }
}

export async function runGitCredentialHelper(
  action: GitCredentialAction,
  stdin: NodeJS.ReadableStream,
  stdout: NodeJS.WritableStream,
  source: GitCredentialSource,
): Promise<void> {
  if (action !== 'get') return

  const fields = parseCredentialRequest(await text(stdin))
  const token = source.kind === 'delegation' ? githubCredentials().delegated(source.deviceId)
    : source.kind === 'member-home' ? memberHomeToken()
    : githubCredentials().ownerAccountCopy() ?? readHostCredential('github', githubStoredTokenSchema)?.accessToken ?? null
  const credential = credentialFor(fields, token)
  if (credential) stdout.write(`username=${credential.username}\npassword=${credential.password}\n`)
}
