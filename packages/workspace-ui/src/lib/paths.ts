import { isChat } from '@solus/contracts/chat'
import { hostPathBaseName, trimTrailingSeparators } from '@solus/contracts/host-path'

export function abbreviateHome(path: string | null | undefined): string {
  if (!path) return '~'
  return path
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^\/home\/[^/]+/, '~')
    .replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/i, '~')
}

export const CHAT_LABEL = 'Chat'

export function displayDirName(path: string | null | undefined): string {
  if (isChat(path)) return CHAT_LABEL
  return abbreviateHome(path)
}

export function projectDirLabel(path: string | null | undefined): string {
  if (isChat(path)) return CHAT_LABEL
  const dir = path ? trimTrailingSeparators(path) : path
  if (!dir || dir === '~') return '~'
  return hostPathBaseName(dir) || abbreviateHome(dir)
}
