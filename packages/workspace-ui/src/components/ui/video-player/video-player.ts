
export const VIDEO_PRELOAD_ROOT_MARGIN = '200px'

export const VIDEO_LOAD_SETTLE_MS = 200

export function videoPreload(hasSettledInView: boolean): 'none' | 'metadata' {
  return hasSettledInView ? 'metadata' : 'none'
}

export function videoPlaybackSource(latestSrc: string | null, playingSrc: string | null): string | null {
  return playingSrc ?? latestSrc
}

export function videoErrorOutcome(playingSrc: string | null, latestSrc: string | null): 'use-latest' | 'failed' {
  return playingSrc !== null && latestSrc !== null && playingSrc !== latestSrc ? 'use-latest' : 'failed'
}

export function shouldPauseWhenHidden(isDocumentHidden: boolean, isShownElsewhere: boolean): boolean {
  return isDocumentHidden && !isShownElsewhere
}

export function videoResumeTime(savedTime: number, duration: number): number | null {
  if (!(savedTime > 0) || !Number.isFinite(duration) || duration <= 0) return null
  return Math.min(savedTime, duration)
}

export function videoFirstFrameTime(video: {
  autoplay: boolean
  paused: boolean
  seeking: boolean
  currentTime: number
  duration: number
  playedLength: number
}): number | null {
  if (video.autoplay || !video.paused || video.seeking || video.currentTime !== 0) return null
  if (video.playedLength > 0 || !Number.isFinite(video.duration) || video.duration <= 0) return null
  return Math.min(0.1, video.duration / 2)
}

export function formatVideoDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds < 0) return null
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`
}

export const VIDEO_PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

export function cyclePlaybackRate(rate: number): number {
  const fastest = VIDEO_PLAYBACK_RATES[VIDEO_PLAYBACK_RATES.length - 1]
  return rate >= fastest - 1e-6 ? VIDEO_PLAYBACK_RATES[0] : nextPlaybackRate(rate, 1)
}

export function nextPlaybackRate(rate: number, direction: 1 | -1): number {
  const rates: readonly number[] = VIDEO_PLAYBACK_RATES
  if (direction > 0) return rates.find((r) => r > rate + 1e-6) ?? rates[rates.length - 1]
  return rates.findLast((r) => r < rate - 1e-6) ?? rates[0]
}

export function formatPlaybackRate(rate: number): string {
  return `${Number(rate.toFixed(2))}×`
}

export function clampVideoTime(seconds: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  return Math.min(Math.max(0, seconds), duration)
}

export const VIDEO_FRAME_SECONDS = 1 / 30

export function bufferedFraction(ranges: readonly { end: number }[], duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  const end = ranges.reduce((furthest, range) => Math.max(furthest, range.end), 0)
  return Math.min(1, end / duration)
}

export function scrubFraction(clientX: number, track: { left: number; width: number }): number {
  if (!(track.width > 0)) return 0
  return Math.min(1, Math.max(0, (clientX - track.left) / track.width))
}

export type VideoKeyCommand =
  | { kind: 'toggle-play' }
  | { kind: 'seek-by'; seconds: number }
  | { kind: 'step-frame'; direction: 1 | -1 }
  | { kind: 'seek-to-fraction'; fraction: number }
  | { kind: 'change-rate'; direction: 1 | -1 }
  | { kind: 'toggle-mute' }
  | { kind: 'toggle-loop' }
  | { kind: 'toggle-fullscreen' }
  | { kind: 'toggle-picture-in-picture' }
  | { kind: 'copy-frame' }
  | { kind: 'release-focus' }

const VIDEO_KEY_COMMANDS = {
  ' ': { kind: 'toggle-play' },
  k: { kind: 'toggle-play' },
  ArrowLeft: { kind: 'seek-by', seconds: -5 },
  ArrowRight: { kind: 'seek-by', seconds: 5 },
  j: { kind: 'seek-by', seconds: -10 },
  l: { kind: 'seek-by', seconds: 10 },
  ',': { kind: 'step-frame', direction: -1 },
  '.': { kind: 'step-frame', direction: 1 },
  '<': { kind: 'change-rate', direction: -1 },
  '>': { kind: 'change-rate', direction: 1 },
  Home: { kind: 'seek-to-fraction', fraction: 0 },
  End: { kind: 'seek-to-fraction', fraction: 1 },
  m: { kind: 'toggle-mute' },
  r: { kind: 'toggle-loop' },
  f: { kind: 'toggle-fullscreen' },
  p: { kind: 'toggle-picture-in-picture' },
  c: { kind: 'copy-frame' },
  Escape: { kind: 'release-focus' },
} as const satisfies Record<string, VideoKeyCommand>

function isVideoKey(key: string): key is keyof typeof VIDEO_KEY_COMMANDS {
  return Object.hasOwn(VIDEO_KEY_COMMANDS, key)
}

export function videoKeyCommand(event: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
}): VideoKeyCommand | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null
  if (/^[0-9]$/.test(event.key)) return { kind: 'seek-to-fraction', fraction: Number(event.key) / 10 }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  return isVideoKey(key) ? VIDEO_KEY_COMMANDS[key] : null
}

export function videoControlsVisible(state: {
  hasStarted: boolean
  paused: boolean
  isPointerActive: boolean
  isPointerOnControls: boolean
  isScrubbing: boolean
  hasKeyboardFocus: boolean
}): boolean {
  return (state.hasStarted && state.paused) || state.isPointerActive || state.isPointerOnControls ||
    state.isScrubbing || state.hasKeyboardFocus
}

export const VIDEO_CONTROLS_IDLE_MS = 2000
