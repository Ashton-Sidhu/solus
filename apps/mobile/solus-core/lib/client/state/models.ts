import { mFallback, msg } from 'gt-react-native'

type MFunctionType = typeof mFallback

export function formatWorkingDurationLabel(
  elapsedMs: number,
  resolve: MFunctionType = mFallback,
): string {
  const seconds = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0
  if (seconds < 60) return resolve(msg('{count}s', { count: seconds }))
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return resolve(msg('{count}m', { count: minutes }))
  return resolve(
    msg('{hours}h {minutes}m', { hours: Math.floor(minutes / 60), minutes: minutes % 60 }),
  )
}
