import { copyFileSync, constants, existsSync, renameSync, rmSync, unlinkSync } from 'fs'
import { join } from 'path'
import { createLogger } from '../logger'
import { dataDir, solusDir } from '../platform/paths'
import { DELEGATIONS_FILE } from '../sync/delegations'
import { UPLINK_TOKENS_FILE } from '../transport/uplink/link'
import { HOST_KEY_FILE, loadHostKey } from './host-credential'
import { readStoredRegistration } from './host-registration'

const log = createLogger('main', 'host-files-repair')

export function moveHostFilesToSolusDir(): void {
  const from = dataDir()
  const to = solusDir()
  if (from === to) return
  try {
    const registration = readStoredRegistration()
    if (!registration) return
    if (loadHostKey(from)?.generation === registration.generation) moveFile(from, to, HOST_KEY_FILE)
    if (loadHostKey()?.generation !== registration.generation) return
    moveFile(from, to, DELEGATIONS_FILE)
    moveFile(from, to, UPLINK_TOKENS_FILE)
  } catch (error) {
    log.warn('host_files_move_failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

function moveFile(from: string, to: string, name: string): void {
  const source = join(from, name)
  const target = join(to, name)
  if (!existsSync(source) || existsSync(target)) return
  const staged = `${target}.moving`
  rmSync(staged, { force: true })
  copyFileSync(source, staged, constants.COPYFILE_EXCL)
  renameSync(staged, target)
  unlinkSync(source)
  log.info('host_file_moved', { file: name })
}
