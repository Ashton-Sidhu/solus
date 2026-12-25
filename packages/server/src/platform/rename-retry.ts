import { renameSync } from 'node:fs'
import { rename as renamePath } from 'node:fs/promises'

const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])
const ATTEMPTS = 20
const RETRY_DELAY_MS = 100

export async function renameRetrying(
  from: string,
  to: string,
  platform: NodeJS.Platform = process.platform,
  rename: (from: string, to: string) => Promise<void> = renamePath,
  delayMs = RETRY_DELAY_MS,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : ''
      if (platform !== 'win32' || attempt >= ATTEMPTS || !RETRY_CODES.has(code)) throw error
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
}

export function renameRetryingSync(from: string, to: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : ''
      if (process.platform !== 'win32' || attempt >= ATTEMPTS || !RETRY_CODES.has(code)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_DELAY_MS)
    }
  }
}
