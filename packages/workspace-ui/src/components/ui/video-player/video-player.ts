/**
 * Rules for one inline video. Every tab stays mounted, so a transcript can hold
 * many players at once: none of them loads bytes before it is near the
 * viewport, and none keeps playing when its window is hidden.
 */

/** How far outside the viewport a player starts to load its metadata. */
export const VIDEO_PRELOAD_ROOT_MARGIN = '200px'

/** How long the scroll must stop before a player near the viewport loads. A
 *  player that only scrolls past never starts a media pipeline. */
export const VIDEO_LOAD_SETTLE_MS = 200

/** A player loads nothing until it has settled near the viewport, then only
 *  the header: enough for the first frame and the duration. */
export function videoPreload(hasSettledInView: boolean): 'none' | 'metadata' {
  return hasSettledInView ? 'metadata' : 'none'
}

/**
 * The source the element plays. A signed URL is renewed while a video plays;
 * swapping it then would restart the stream, so the playing source holds until
 * the video pauses or ends and only then gives way to the latest one.
 */
export function videoPlaybackSource(latestSrc: string | null, playingSrc: string | null): string | null {
  return playingSrc ?? latestSrc
}

/**
 * What a load error means. A held source that has since been renewed has most
 * likely expired, so the player moves to the new URL; the latest URL failing is
 * a real failure.
 */
export function videoErrorOutcome(playingSrc: string | null, latestSrc: string | null): 'use-latest' | 'failed' {
  return playingSrc !== null && latestSrc !== null && playingSrc !== latestSrc ? 'use-latest' : 'failed'
}

/** A hidden window pauses its videos, except the one the user put in
 *  fullscreen or picture in picture, which is still on screen. */
export function shouldPauseWhenHidden(isDocumentHidden: boolean, isShownElsewhere: boolean): boolean {
  return isDocumentHidden && !isShownElsewhere
}

/**
 * Where a reloaded source starts. A renewed URL or a retry reloads the element,
 * which resets it to zero; the playhead returns to where the user left it. Null
 * means there is nothing to restore.
 */
export function videoResumeTime(savedTime: number, duration: number): number | null {
  if (!(savedTime > 0) || !Number.isFinite(duration) || duration <= 0) return null
  return Math.min(savedTime, duration)
}

/**
 * The seek that paints a first frame without playing. A `preload="metadata"`
 * video shows black until it has a frame; a tiny seek decodes one. Null when
 * the video has already started, or is anywhere but the very start.
 */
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

/** `0:07`, `2:05`, `1:02:03`. Null when the duration is not known. */
export function formatVideoDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds < 0) return null
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`
}

/** The speeds the player steps through, slowest first. */
export const VIDEO_PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

/** The speed button steps up and starts again from the slowest. */
export function cyclePlaybackRate(rate: number): number {
  const fastest = VIDEO_PLAYBACK_RATES[VIDEO_PLAYBACK_RATES.length - 1]
  return rate >= fastest - 1e-6 ? VIDEO_PLAYBACK_RATES[0] : nextPlaybackRate(rate, 1)
}

/** The next speed up or down. A speed off the list moves to its nearest
 *  neighbour in that direction; the ends hold. */
export function nextPlaybackRate(rate: number, direction: 1 | -1): number {
  const rates: readonly number[] = VIDEO_PLAYBACK_RATES
  if (direction > 0) return rates.find((r) => r > rate + 1e-6) ?? rates[rates.length - 1]
  return rates.findLast((r) => r < rate - 1e-6) ?? rates[0]
}

/** `1×`, `1.5×`, `0.75×`. */
export function formatPlaybackRate(rate: number): string {
  return `${Number(rate.toFixed(2))}×`
}

/** A playhead inside the video. Zero when the duration is not known. */
export function clampVideoTime(seconds: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  return Math.min(Math.max(0, seconds), duration)
}

/** One frame at the frame rate the browser recorder writes. A video file
 *  does not tell the element its own frame rate. */
export const VIDEO_FRAME_SECONDS = 1 / 30

/** How far the downloaded bytes reach, as a share of the duration. */
export function bufferedFraction(ranges: readonly { end: number }[], duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  const end = ranges.reduce((furthest, range) => Math.max(furthest, range.end), 0)
  return Math.min(1, end / duration)
}

/** The playhead share under a pointer on the scrub track. */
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
  | { kind: 'release-focus' }

/** The player's own keys, the same as common web players. */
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
  Escape: { kind: 'release-focus' },
} as const satisfies Record<string, VideoKeyCommand>

function isVideoKey(key: string): key is keyof typeof VIDEO_KEY_COMMANDS {
  return Object.hasOwn(VIDEO_KEY_COMMANDS, key)
}

/**
 * The command for a key. The keys act only while the player has focus. A key
 * with ⌘, ⌃, or ⌥ is a workspace shortcut and passes through. A letter acts
 * in either case; a digit jumps to that tenth of the video.
 */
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

/**
 * Whether the floating controls show. Before the first play the big Play
 * button is enough, so the bar waits for the pointer. After that the bar stays
 * while the video is paused, while the user scrubs, points at it, or moves
 * the pointer, and while a key moved focus into it. During playback it gets
 * out of the way.
 */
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

/** How long a still pointer keeps the controls on screen during playback. */
export const VIDEO_CONTROLS_IDLE_MS = 2000
