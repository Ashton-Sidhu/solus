import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { request } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { resolveHomePath } from '../platform/paths'

export const vaultRoute = z.string().max(2048).regex(/^(?!\.{1,2}(?:\/|$))[a-zA-Z0-9_.-]{1,128}(?:\/(?!\.{1,2}(?:\/|$))[a-zA-Z0-9_.-]{1,128})*$/)
const responseSchema = z.object({
  version: z.literal(1),
  status: z.enum(['ok', 'approved', 'pending', 'denied', 'failed', 'unavailable']),
  routes: z.array(vaultRoute).max(4096).optional(),
  code: z.number().int().min(100).max(599).optional(),
  body: z.string().max(65536).optional(),
  redacted: z.boolean().optional(),
  truncated: z.boolean().optional(),
}).strict()

export interface VaultOperation {
  action: 'list' | 'request' | 'http'
  route?: string
}

export function agenticVaultEnabled(): boolean {
  return isAbsolute(process.env.SOLUS_VAULT_PROFILE ?? '')
}

async function clientPath(profile: string, cwd: string, provider: string, projectId: string | null): Promise<string> {
  function pathFor(subject: string): string {
    const clientId = createHash('sha256').update(subject).update('\0').update(provider).digest('hex')
    return join(profile, 'clients', clientId)
  }
  if (projectId) {
    const path = pathFor('project\0' + projectId)
    try {
      await lstat(path)
      return path
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
  }
  return pathFor(await realpath(resolveHomePath(cwd)))
}

export async function callAgenticVault(input: VaultOperation, cwd: string, provider: string, signal: AbortSignal, projectId: string | null = null) {
  const profile = process.env.SOLUS_VAULT_PROFILE
  if (!profile || !isAbsolute(profile) || !cwd || signal.aborted) throw new Error('Vault unavailable')
  const path = await clientPath(profile, cwd, provider, projectId)
  const info = await lstat(path)
  if (!info.isFile() || info.size !== 32 || (info.mode & 0o077) !== 0) throw new Error('Vault client unavailable')
  const key = await readFile(path)
  try {
    if (key.length !== 32) throw new Error('Invalid vault client')
    const text = await new Promise<string>((resolve, reject) => {
      const req = request({
        socketPath: join(profile, 'agent.sock'),
        path: '/v1/agent',
        method: 'POST',
        agent: false,
        signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
        headers: { Host: 'vault.local', Authorization: `Bearer ${key.toString('base64url')}`, 'Content-Type': 'application/json' },
      }, (res) => {
        if (res.statusCode !== 200) {
          res.destroy()
          reject(new Error('Vault refused the operation'))
          return
        }
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          text += chunk
          if (text.length > 512 * 1024) res.destroy(new Error('Vault response too large'))
        })
        res.on('error', reject)
        res.on('end', () => resolve(text))
      })
      req.on('error', reject)
      req.end(JSON.stringify({ version: 1, action: input.action, route: input.route }))
    })
    return responseSchema.parse(JSON.parse(text))
  } finally {
    key.fill(0)
  }
}
