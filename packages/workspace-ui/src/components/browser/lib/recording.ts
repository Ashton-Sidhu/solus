import type { BrowserPage, BrowserRecordingRef } from '@solus/contracts/browser-types'


export function recordingClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function recordingElapsed(startedAt: number, now: number): string {
  return recordingClock(now - startedAt).padStart(5, '0')
}

export function recordingSize(bytes: number): string {
  return `${Math.max(0.1, bytes / 1024 / 1024).toFixed(1)} MB`
}

export function recordingStopNote(recording: BrowserRecordingRef): string | null {
  switch (recording.stoppedBy) {
    case 'duration-limit': return 'Stopped at the 5-minute limit'
    case 'size-limit': return 'Stopped at the 50 MiB limit'
    case 'page-closed': return 'Stopped when the page closed'
    default: return null
  }
}

export function recordingTitle(recording: BrowserRecordingRef): string {
  return recording.title || recording.url || 'Browser'
}

export function recordingAspectRatio(recording: Pick<BrowserRecordingRef, 'viewport'>): number | null {
  const match = /(\d+)\s*×\s*(\d+)\s*$/.exec(recording.viewport)
  if (!match) return null
  const width = Number(match[1])
  const height = Number(match[2])
  return width > 0 && height > 0 ? width / height : null
}

export function recordingCaption(recording: BrowserRecordingRef): string {
  return [
    recording.viewport,
    recordingClock(recording.durationMs),
    recordingSize(recording.sizeBytes),
  ].filter(Boolean).join(' · ')
}

export type RecordControl =
  | { kind: 'idle'; disabledReason: string | null }
  | { kind: 'recording'; label: string; startedAt: number; isStopping: boolean }

export function recordControl(input: {
  page: Pick<BrowserPage, 'recording' | 'devToolsOpen'>
  canRecord: boolean | undefined
  request: 'starting' | 'stopping' | null
}): RecordControl {
  const { page, canRecord, request } = input
  if (page.recording) {
    return {
      kind: 'recording',
      label: page.recording.startedBy === 'agent' ? 'Agent is recording' : 'Recording',
      startedAt: page.recording.startedAt,
      isStopping: request === 'stopping',
    }
  }
  let disabledReason: string | null = null
  if (canRecord === undefined) disabledReason = 'Checking whether this host can record'
  else if (!canRecord) {
    disabledReason = 'This host cannot record browser pages. Install the browser runtime on the host, or update it.'
  } else if (page.devToolsOpen) disabledReason = 'Close DevTools to record this page'
  else if (request === 'starting') disabledReason = 'Starting the recording'
  else if (request === 'stopping') disabledReason = 'Saving the recording'
  return { kind: 'idle', disabledReason }
}
