import { localApi } from '@solus/client-core/local-api'
import { VIDEO_FRAME_SECONDS, clampVideoTime } from './video-player'


export function togglePlay(video: HTMLVideoElement): void {
  if (video.paused || video.ended) void video.play().catch(() => {})
  else video.pause()
}

export function seekVideoTo(video: HTMLVideoElement, seconds: number): void {
  video.currentTime = clampVideoTime(seconds, video.duration)
}

export function stepVideoFrame(video: HTMLVideoElement, direction: 1 | -1): void {
  video.pause()
  seekVideoTo(video, video.currentTime + direction * VIDEO_FRAME_SECONDS)
}

export async function toggleVideoFullscreen(player: HTMLElement): Promise<void> {
  if (player.ownerDocument.fullscreenElement === player) await player.ownerDocument.exitFullscreen()
  else await player.requestFullscreen()
}

export function canUsePictureInPicture(video: HTMLVideoElement): boolean {
  return video.ownerDocument.pictureInPictureEnabled === true && !video.disablePictureInPicture
}

export async function toggleVideoPictureInPicture(video: HTMLVideoElement): Promise<void> {
  if (video.ownerDocument.pictureInPictureElement === video) await video.ownerDocument.exitPictureInPicture()
  else await video.requestPictureInPicture()
}

export async function downloadVideo(src: string, name = ''): Promise<void> {
  if (localApi.downloadHostAsset && (await localApi.downloadHostAsset(src).catch(() => false))) return
  const link = document.createElement('a')
  link.href = src
  link.download = name
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.referrerPolicy = 'no-referrer'
  document.body.append(link)
  link.click()
  link.remove()
}
