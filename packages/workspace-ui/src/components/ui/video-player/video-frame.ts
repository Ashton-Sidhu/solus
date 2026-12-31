import { isSignedAssetPath } from '@solus/contracts/signed-asset-path'

/**
 * A canvas gives back the pixels of another origin's video only when the video loaded with CORS.
 * A Solus host allows every origin on its signed URLs. Other sites might not, and a video that
 * asks for CORS from one of them does not load.
 */
export function videoCrossOrigin(src: string): 'anonymous' | undefined {
  const path = URL.parse(src, document.baseURI)?.pathname
  return path && isSignedAssetPath(path) ? 'anonymous' : undefined
}

function seekSettled(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const listening = new AbortController()
    const { signal } = listening
    video.addEventListener('seeked', () => { listening.abort(); resolve() }, { signal })
    for (const type of ['error', 'emptied']) {
      video.addEventListener(type, () => { listening.abort(); reject(new Error('Video unavailable')) }, { signal })
    }
  })
}

export async function videoFramePng(video: HTMLVideoElement): Promise<Blob> {
  if (video.seeking) await seekSettled(video)
  if (video.readyState < video.HAVE_CURRENT_DATA) throw new Error('The video is still loading')
  const canvas = video.ownerDocument.createElement('canvas')
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not copy the frame')
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => {
    canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('Could not copy the frame'))), 'image/png')
  })
}
