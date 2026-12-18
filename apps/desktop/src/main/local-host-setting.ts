import { existsSync, readFileSync, writeFileSync } from 'fs'
import { z } from 'zod'
import { otherServerOnDataFolder, type ServerLock } from '@solus/server/host/server-lock'

const localHostSettingSchema = z.object({ enabled: z.boolean() })

export function readLocalHostEnabled(path: string): boolean {
  if (!existsSync(path)) return true
  try {
    return localHostSettingSchema.parse(JSON.parse(readFileSync(path, 'utf-8'))).enabled
  } catch {
    return false
  }
}

export function writeLocalHostEnabled(path: string, enabled: boolean): void {
  writeFileSync(path, JSON.stringify({ enabled }, null, 2), { mode: 0o600 })
}

export async function desktopHostMode(enabled: boolean, headless: boolean): Promise<'embedded' | 'off' | ServerLock> {
  if (headless) return 'embedded'
  if (!enabled) return 'off'
  return await otherServerOnDataFolder() ?? 'embedded'
}
