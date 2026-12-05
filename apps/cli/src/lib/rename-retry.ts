import { renameSync } from 'node:fs'

const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])
const ATTEMPTS = 20
const RETRY_DELAY_MS = 100

export function renameRetrying(from: string, to: string, platform: NodeJS.Platform = process.platform, rename: (from: string, to: string) => void = renameSync): void {
  for (let attempt = 1; ; attempt++) {
    try {
      rename(from, to)
      return
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : ''
      if (platform !== 'win32' || attempt >= ATTEMPTS || !RETRY_CODES.has(code)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_DELAY_MS)
    }
  }
}
