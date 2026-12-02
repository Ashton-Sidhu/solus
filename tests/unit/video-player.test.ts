import { describe, expect, test } from 'bun:test'
import {
  VIDEO_PLAYBACK_RATES,
  bufferedFraction,
  clampVideoTime,
  cyclePlaybackRate,
  formatPlaybackRate,
  formatVideoDuration,
  nextPlaybackRate,
  scrubFraction,
  shouldPauseWhenHidden,
  videoControlsVisible,
  videoErrorOutcome,
  videoFirstFrameTime,
  videoKeyCommand,
  videoPlaybackSource,
  videoPreload,
  videoResumeTime,
} from '@solus/workspace-ui/components/ui/video-player/video-player'
import { isVideoAttachment, videoAttachmentPath } from '@solus/workspace-ui/lib/video-attachment'
import { uploadProgressPercent } from '@solus/workspace-ui/components/input/lib/attachment-upload'

describe('video player', () => {
  test('loads nothing until it is near the viewport, then only metadata', () => {
    // WHY: every tab stays mounted, so a transcript of recordings would fetch
    // them all at once if a hidden player preloaded.
    expect(videoPreload(false)).toBe('none')
    expect(videoPreload(true)).toBe('metadata')
  })

  test('a renewed URL waits while the video plays and takes over once it pauses', () => {
    // WHY: swapping the source mid-play restarts the stream under the user.
    const playing = 'https://host/api/assets/old'
    const renewed = 'https://host/api/assets/new'
    expect(videoPlaybackSource(renewed, playing)).toBe(playing)
    expect(videoPlaybackSource(renewed, null)).toBe(renewed)
    expect(videoPlaybackSource(null, null)).toBeNull()
  })

  test('an error on a held URL moves to the renewed one; an error on the latest is a failure', () => {
    expect(videoErrorOutcome('https://host/old', 'https://host/new')).toBe('use-latest')
    expect(videoErrorOutcome(null, 'https://host/new')).toBe('failed')
    expect(videoErrorOutcome('https://host/new', 'https://host/new')).toBe('failed')
  })

  test('a reloaded source returns to where the user left it', () => {
    expect(videoResumeTime(12.5, 30)).toBe(12.5)
    expect(videoResumeTime(0, 30)).toBeNull()
    expect(videoResumeTime(40, 30)).toBe(30)
    expect(videoResumeTime(5, Number.NaN)).toBeNull()
  })

  test('a hidden window pauses its videos unless one is fullscreen or in picture in picture', () => {
    expect(shouldPauseWhenHidden(true, false)).toBe(true)
    expect(shouldPauseWhenHidden(true, true)).toBe(false)
    expect(shouldPauseWhenHidden(false, false)).toBe(false)
  })

  test('seeks for a first frame only at the very start of an unplayed video', () => {
    const fresh = { autoplay: false, paused: true, seeking: false, currentTime: 0, duration: 8, playedLength: 0 }
    expect(videoFirstFrameTime(fresh)).toBe(0.1)
    expect(videoFirstFrameTime({ ...fresh, duration: 0.1 })).toBe(0.05)
    expect(videoFirstFrameTime({ ...fresh, currentTime: 3 })).toBeNull()
    expect(videoFirstFrameTime({ ...fresh, playedLength: 1 })).toBeNull()
    expect(videoFirstFrameTime({ ...fresh, duration: Number.POSITIVE_INFINITY })).toBeNull()
  })

  test('formats a duration for the chip', () => {
    expect(formatVideoDuration(7.4)).toBe('0:07')
    expect(formatVideoDuration(125)).toBe('2:05')
    expect(formatVideoDuration(3723)).toBe('1:02:03')
    expect(formatVideoDuration(Number.NaN)).toBeNull()
  })
})

describe('video player controls', () => {
  const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) =>
    videoKeyCommand({ key: k, metaKey: false, ctrlKey: false, altKey: false, ...mods })

  test('the player keys are the common web player keys', () => {
    expect(key(' ')).toEqual({ kind: 'toggle-play' })
    expect(key('k')).toEqual({ kind: 'toggle-play' })
    expect(key('ArrowLeft')).toEqual({ kind: 'seek-by', seconds: -5 })
    expect(key('l')).toEqual({ kind: 'seek-by', seconds: 10 })
    expect(key('.')).toEqual({ kind: 'step-frame', direction: 1 })
    expect(key('>')).toEqual({ kind: 'change-rate', direction: 1 })
    expect(key('5')).toEqual({ kind: 'seek-to-fraction', fraction: 0.5 })
    expect(key('Escape')).toEqual({ kind: 'release-focus' })
    expect(key('x')).toBeNull()
  })

  test('a key with a modifier passes through to the workspace shortcuts', () => {
    // WHY: the player stops the keys it handles; it must never swallow a
    // workspace shortcut such as ⌥⇧K while it has focus.
    expect(key('k', { altKey: true })).toBeNull()
    expect(key('f', { metaKey: true })).toBeNull()
    expect(key('ArrowRight', { ctrlKey: true })).toBeNull()
  })

  test('speed steps along the list and holds at the ends', () => {
    expect(nextPlaybackRate(1, 1)).toBe(1.25)
    expect(nextPlaybackRate(1, -1)).toBe(0.75)
    expect(nextPlaybackRate(2, 1)).toBe(2)
    expect(nextPlaybackRate(0.5, -1)).toBe(0.5)
    expect(nextPlaybackRate(1.1, 1)).toBe(1.25)
    expect(nextPlaybackRate(1.1, -1)).toBe(1)
  })

  test('the speed button starts again from the slowest after the fastest', () => {
    expect(cyclePlaybackRate(1.5)).toBe(2)
    expect(cyclePlaybackRate(2)).toBe(VIDEO_PLAYBACK_RATES[0])
    expect(formatPlaybackRate(1)).toBe('1×')
    expect(formatPlaybackRate(0.75)).toBe('0.75×')
  })

  test('a seek stays inside the video', () => {
    expect(clampVideoTime(-3, 10)).toBe(0)
    expect(clampVideoTime(14, 10)).toBe(10)
    expect(clampVideoTime(4, Number.NaN)).toBe(0)
  })

  test('the scrub track maps the pointer to a share of the video', () => {
    expect(scrubFraction(150, { left: 100, width: 200 })).toBe(0.25)
    expect(scrubFraction(50, { left: 100, width: 200 })).toBe(0)
    expect(scrubFraction(400, { left: 100, width: 200 })).toBe(1)
    expect(scrubFraction(150, { left: 100, width: 0 })).toBe(0)
  })

  test('the buffered bar reaches as far as the furthest loaded range', () => {
    expect(bufferedFraction([{ end: 2 }, { end: 6 }], 8)).toBe(0.75)
    expect(bufferedFraction([], 8)).toBe(0)
    expect(bufferedFraction([{ end: 9 }], 8)).toBe(1)
    expect(bufferedFraction([{ end: 4 }], Number.NaN)).toBe(0)
  })

  test('the bar gets out of the way during playback and stays while paused', () => {
    // WHY: a recording is read frame by frame; a paused video must keep its
    // controls, and a playing one must not cover the page it shows.
    const idle = {
      hasStarted: true,
      paused: false,
      isPointerActive: false,
      isPointerOnControls: false,
      isScrubbing: false,
      hasKeyboardFocus: false,
    }
    expect(videoControlsVisible(idle)).toBe(false)
    expect(videoControlsVisible({ ...idle, paused: true })).toBe(true)
    expect(videoControlsVisible({ ...idle, isPointerActive: true })).toBe(true)
    expect(videoControlsVisible({ ...idle, isPointerOnControls: true })).toBe(true)
    expect(videoControlsVisible({ ...idle, isScrubbing: true })).toBe(true)
    expect(videoControlsVisible({ ...idle, hasKeyboardFocus: true })).toBe(true)
  })

  test('before the first play only the big Play button shows', () => {
    expect(videoControlsVisible({
      hasStarted: false,
      paused: true,
      isPointerActive: false,
      isPointerOnControls: false,
      isScrubbing: false,
      hasKeyboardFocus: false,
    })).toBe(false)
  })
})

describe('video attachments', () => {
  test('a video is recognised by type or, when the type is generic, by name', () => {
    expect(isVideoAttachment({ type: 'file', name: 'bug.mp4', mimeType: 'video/mp4' })).toBe(true)
    expect(isVideoAttachment({ type: 'file', name: 'bug.mov', mimeType: 'application/octet-stream' })).toBe(true)
    expect(isVideoAttachment({ type: 'file', name: 'spec.mp4', mimeType: 'application/pdf' })).toBe(false)
    expect(isVideoAttachment({ type: 'image', name: 'shot.png', mimeType: 'image/png' })).toBe(false)
  })

  test('a streamed upload has no playable path until its bytes land', () => {
    // WHY: before the upload finishes `path` is only the file name; resolving it
    // on the host would fail or find another file.
    expect(videoAttachmentPath({ path: 'bug.mp4' })).toBeNull()
    expect(videoAttachmentPath({ path: 'bug.mp4', hostPath: '/srv/attachments/s/0-bug.mp4' })).toBe('/srv/attachments/s/0-bug.mp4')
    expect(videoAttachmentPath({ path: '/Users/me/bug.mp4' })).toBe('/Users/me/bug.mp4')
  })

  test('a saved attachment without a client path uses its host path when available', () => {
    // WHY: a prompt image reference can omit path; opening its transcript must
    // still allow the host file to be copied.
    expect(videoAttachmentPath({ hostPath: '/srv/attachments/bug.mp4' })).toBe('/srv/attachments/bug.mp4')
    expect(videoAttachmentPath({})).toBeNull()
  })

  test('upload progress never reads 100% before the host answers', () => {
    expect(uploadProgressPercent(50, 100)).toBe(50)
    expect(uploadProgressPercent(100, 100)).toBe(99)
    expect(uploadProgressPercent(0, 0)).toBe(0)
  })
})
