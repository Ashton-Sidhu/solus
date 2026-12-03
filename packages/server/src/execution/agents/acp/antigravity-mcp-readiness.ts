import { lstat, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { ANTIGRAVITY_APP_DATA_DIR } from './antigravity-auth'

const WAIT_MS = 5_000
const POLL_MS = 100
const MAX_CONFIG_BYTES = 256 * 1024
const configSchema = z.object({
  mcpServers: z.record(z.string(), z.object({ disabled: z.boolean().optional() })),
})

async function enabledServers(profile: string, signal: AbortSignal): Promise<string[]> {
  const config = join(profile, 'config', 'mcp_config.json')
  try {
    // The host login can link this file to the host user's Gemini config.
    const file = await stat(config)
    if (!file.isFile() || file.size > MAX_CONFIG_BYTES) return []
    const parsed = configSchema.safeParse(JSON.parse(await readFile(config, { encoding: 'utf8', signal })))
    if (!parsed.success) return []
    return Object.entries(parsed.data.mcpServers)
      .filter(([name, server]) => server.disabled !== true && name && name !== '.' && name !== '..' && !/[\\/]/.test(name))
      .map(([name]) => name)
  } catch {
    return []
  }
}

async function waitForMarkers(profile: string, startedAt: number, signal: AbortSignal): Promise<void> {
  let pending = await enabledServers(profile, signal)
  const cache = join(profile, ANTIGRAVITY_APP_DATA_DIR, 'mcp')
  while (pending.length > 0 && !signal.aborted) {
    const states = await Promise.all(pending.map((name) => lstat(join(cache, name)).catch(() => null)))
    pending = pending.filter((_, index) => {
      const marker = states[index]
      return !marker?.isDirectory() || marker.mtimeMs < startedAt
    })
    if (pending.length > 0) await delay(POLL_MS, undefined, { signal }).catch(() => {})
  }
}

/**
 * agy updates each server's cache directory after it lists the tools (T3 Code PR #48019).
 * Wait for a fresh marker and let agy load the tools from its own config.
 */
export async function waitForAntigravityMcp(profile: string, startedAt: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return
  const finished = new AbortController()
  const waitSignal = AbortSignal.any([signal, finished.signal])
  try {
    await Promise.race([
      waitForMarkers(profile, startedAt, waitSignal),
      delay(WAIT_MS, undefined, { signal: waitSignal }).catch(() => {}),
    ])
  } finally {
    finished.abort()
  }
}
