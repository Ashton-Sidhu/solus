import { isChat } from '@solus/contracts/chat'
import { hostPathBaseName, trimTrailingSeparators } from '@solus/contracts/host-path'

export function abbreviateHome(path: string | null | undefined): string {
  if (!path) return '~'
  return path
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^\/home\/[^/]+/, '~')
    .replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/i, '~')
}

export function truncateMiddle(value: string, maxLength = 48): string {
  if (value.length <= maxLength) return value
  const tail = Math.max(1, Math.floor((maxLength - 1) * 0.6))
  const head = Math.max(1, maxLength - 1 - tail)
  return `${value.slice(0, head)}…${value.slice(value.length - tail)}`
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
