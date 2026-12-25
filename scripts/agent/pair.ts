// Mints a fresh pairing link for a running dev host, as `solus pair` does, without building the CLI.
// Usage: bun scripts/agent/pair.ts [--data-dir <dir>] [--origin <url-the-client-can-reach>]
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { createAdminHeaders, readServerKeys } from '@solus/contracts/admin-auth'

const { values } = parseArgs({ options: { 'data-dir': { type: 'string' }, origin: { type: 'string' } } })
const dataDir = resolve(values['data-dir'] ?? '.solus-dev/headless')

const lock = z.object({ pid: z.number(), port: z.number(), host: z.string() })
  .parse(JSON.parse(readFileSync(join(dataDir, 'server.lock'), 'utf8')))
process.kill(lock.pid, 0)
const keys = readServerKeys(dataDir)
if (!keys) throw new Error(`No server-keys.json in ${dataDir}`)

const host = lock.host === '0.0.0.0' || lock.host === '::' ? '127.0.0.1' : lock.host
const response = await fetch(`http://${host}:${lock.port}/pair/open`, { method: 'POST', headers: { ...createAdminHeaders(keys.signingKey) } })
if (!response.ok) throw new Error(`Could not create a pairing token: ${response.status} ${await response.text()}`)
const { token } = z.object({ token: z.string() }).parse(await response.json())

const origin = (values.origin ?? `http://127.0.0.1:${lock.port}`).replace(/\/$/, '')
console.log(`Pair URL: ${origin}/pair#token=${token}`)
