import { solusApiOperations } from './operations'

const RECORD_V1_SEGMENTS: ReadonlySet<string> = new Set(
  Object.values(solusApiOperations).map(operation => operation.path.split('/')[1]),
)
const RECORD_PATHS: ReadonlySet<string> = new Set(['/health', '/auth/share-link', '/auth/refresh', '/auth/revoke'])
const RECORD_PATH_ROOTS = ['/ws', '/runner', '/api/assets', '/api/uploads'] as const

export function isRecordServicePath(pathname: string): boolean {
  if (RECORD_PATHS.has(pathname)) return true
  if (RECORD_PATH_ROOTS.some(route => pathname === route || pathname.startsWith(route + '/'))) return true
  if (!pathname.startsWith('/v1/')) return false
  return RECORD_V1_SEGMENTS.has(pathname.slice(4).split('/')[0])
}
