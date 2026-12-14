import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { request } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { resolveHomePath } from '../platform/paths'

const route = z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/)
const responseSchema = z.object({
  version: z.literal(1),
  status: z.enum(['ok', 'approved', 'pending', 'denied', 'failed', 'unavailable']),
  routes: z.array(route).max(4096).optional(),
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

export async function callAgenticVault(input: VaultOperation, cwd: string, provider: string, signal: AbortSignal) {
  const profile = process.env.SOLUS_VAULT_PROFILE
  if (!profile || !isAbsolute(profile) || !cwd || signal.aborted) throw new Error('Vault unavailable')
  const folder = await realpath(resolveHomePath(cwd))
  const clientId = createHash('sha256').update(folder).update('\0').update(provider).digest('hex')
  const path = join(profile, 'clients', clientId)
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
