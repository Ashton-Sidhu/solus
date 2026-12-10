import { getContext, setContext } from 'svelte'

export interface MediaGalleryImage {
  href: string
  name: string
}

const MEDIA_GALLERY = Symbol('media-gallery')

export function setMediaGallery(images: () => MediaGalleryImage[]): void {
  setContext(MEDIA_GALLERY, images)
}

export function getMediaGallery(): (() => MediaGalleryImage[]) | undefined {
  return getContext<(() => MediaGalleryImage[]) | undefined>(MEDIA_GALLERY)
}
