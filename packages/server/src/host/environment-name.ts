import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, unwatchFile, watchFile, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { HOST_LABEL_MAX_LENGTH } from '@solus/contracts/host-list'

const fileName = 'environment-name'
export const environmentNameSchema = z.string().trim().min(1).max(HOST_LABEL_MAX_LENGTH).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u, 'Enter a single-line environment name.')

export function readEnvironmentName(dir: string): string | null {
  try {
    const parsed = environmentNameSchema.safeParse(readFileSync(join(dir, fileName), 'utf8'))
    return parsed.success ? parsed.data : null
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}

export function writeEnvironmentName(dir: string, value: string | null): void {
  const file = join(dir, fileName)
  if (value === null) {
    rmSync(file, { force: true })
    return
  }
  const name = environmentNameSchema.parse(value)
  mkdirSync(dir, { recursive: true })
  const temp = join(dir, fileName + '.' + randomUUID())
  try {
    writeFileSync(temp, name, { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function watchEnvironmentName(dir: string, changed: () => void): () => void {
  const file = join(dir, fileName)
  watchFile(file, { persistent: false, interval: 250 }, changed)
  return () => unwatchFile(file, changed)
}
