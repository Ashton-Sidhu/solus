import { localApi } from '@solus/client-core/local-api'
import { VIDEO_FRAME_SECONDS, clampVideoTime } from './video-player'

/**
 * What the floating controls do to one video. The element is the source of
 * truth: the player reads its state back through its events.
 */

export function togglePlay(video: HTMLVideoElement): void {
  if (video.paused || video.ended) void video.play().catch(() => {})
  else video.pause()
}

export function seekVideoTo(video: HTMLVideoElement, seconds: number): void {
  video.currentTime = clampVideoTime(seconds, video.duration)
}

/** One frame at a time is for reading a frame, so it pauses first. */
export function stepVideoFrame(video: HTMLVideoElement, direction: 1 | -1): void {
  video.pause()
  seekVideoTo(video, video.currentTime + direction * VIDEO_FRAME_SECONDS)
}

/** Fullscreen takes the whole player, so the floating controls go with it. */
export async function toggleVideoFullscreen(player: HTMLElement): Promise<void> {
  if (document.fullscreenElement === player) await document.exitFullscreen()
  else await player.requestFullscreen()
}

export function canUsePictureInPicture(video: HTMLVideoElement): boolean {
  return document.pictureInPictureEnabled === true && !video.disablePictureInPicture
}

export async function toggleVideoPictureInPicture(video: HTMLVideoElement): Promise<void> {
  if (document.pictureInPictureElement === video) await document.exitPictureInPicture()
  else await video.requestPictureInPicture()
}

/**
 * Save the video to this device. The desktop downloads a signed host URL
 * itself. A browser follows a link: the host names the file in its
 * Content-Disposition, and a URL on another origin opens in a new tab, where
 * the browser's own Save works.
 */
export async function downloadVideo(src: string): Promise<void> {
  if (localApi.downloadHostAsset && (await localApi.downloadHostAsset(src).catch(() => false))) return
  const link = document.createElement('a')
  link.href = src
  link.download = ''
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.referrerPolicy = 'no-referrer'
  document.body.append(link)
  link.click()
  link.remove()
}
