import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { expandHome, startsAtHome } from '../files/host-path'
import { homedir } from 'os'
import { join } from 'path'
import packageJson from '../../../../package.json'
import { platformServices } from './services'

export function dataDir(): string {
  const appInfo = platformServices().appInfo
  if (appInfo) return appInfo.userDataPath
  return process.env.SOLUS_DATA_DIR || join(homedir(), '.solus')
}

export function solusDir(): string {
  return process.env.SOLUS_DATA_DIR || join(homedir(), '.solus')
}

export function resolveHomePath(path: string): string {
  if (path === NEW_CHAT_DIRECTORY) throw new Error('A new chat has no folder until its session starts')
  if (!path) return homedir()
  return startsAtHome(path) ? expandHome(path) : path
}

export function logsDir(): string {
  const appInfo = platformServices().appInfo
  if (appInfo) return appInfo.logsPath
  return join(dataDir(), 'logs')
}

export function bundledResourcesDir(): string {
  const appInfo = platformServices().appInfo
  if (appInfo) return join(appInfo.appPath, 'resources')
  if (process.env.SOLUS_INSTALL_DIR) return join(process.env.SOLUS_INSTALL_DIR, 'resources')
  return join(process.cwd(), 'resources')
}

export function appVersion(): string {
  return platformServices().appInfo?.version ?? packageJson.version
}

export function isPackagedRuntime(): boolean {
  const appInfo = platformServices().appInfo
  return appInfo?.isPackaged === true || !!process.env.SOLUS_INSTALL_DIR || (!appInfo && process.env.NODE_ENV === 'production')
}
