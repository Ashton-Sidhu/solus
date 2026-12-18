import type { FilePreviewRequest } from '../../../lib/filePreview'
import { isGithubAttachment } from '../../../lib/githubMarkdown'
import { githubMediaUrls } from '../../../lib/github-media-urls'
import { HostMediaUrl } from '../../../lib/host-media-url.svelte'
import { isMarkdownVideo } from '../../conversation/lib/markdown-image'
import { mediaRequest } from './media-request'

export type MediaKind = 'image' | 'video'

export interface MediaSize { width: number; height: number }

const NATURAL_SIZE_LIMIT = 512
const naturalSizes = new Map<string, MediaSize>()

function rememberNaturalSize(key: string, size: MediaSize): void {
  naturalSizes.delete(key)
  naturalSizes.set(key, size)
  if (naturalSizes.size > NATURAL_SIZE_LIMIT) naturalSizes.delete(naturalSizes.keys().next().value!)
}

export interface MediaReference {
  href: string
  hostPath?: string
  kind?: MediaKind
  location: FilePreviewRequest['source']
}

export class MediaSource {
  readonly #reference: () => MediaReference
  readonly #hosted: HostMediaUrl
  #otherKindHref = $state<string | null>(null)
  #triedOtherKindHref: string | null = null
  #brokenUrl = $state<string | null>(null)
  #loadedSize = $state.raw<{ key: string; size: MediaSize } | null>(null)

  constructor(reference: () => MediaReference) {
    this.#reference = reference
    this.#hosted = new HostMediaUrl(() => this.request)
  }

  readonly request = $derived.by(() => {
    const { href, hostPath, location } = this.#reference()
    return mediaRequest(href, location, hostPath)
  })

  readonly isOtherKind = $derived.by(() => this.#otherKindHref === this.#reference().href)

  readonly kind = $derived.by((): MediaKind => {
    const { href, kind } = this.#reference()
    const declared = kind ?? (isMarkdownVideo(href, this.request?.path ?? null, this.request?.assetId ?? null) ? 'video' : 'image')
    return this.isOtherKind === (declared === 'image') ? 'video' : 'image'
  })

  readonly url = $derived.by(() => {
    const { href, hostPath } = this.#reference()
    if (!this.request) return hostPath ? null : href || null
    return this.#hosted.url ?? (this.#hosted.hasFailed && !hostPath && this.kind === 'image' ? href : null)
  })

  readonly hostRefused = $derived.by(() => this.#hosted.hasFailed)

  readonly #sizeKey = $derived.by(() => {
    const { href, hostPath, location } = this.#reference()
    return `${location?.serverId ?? ''}\0${this.request?.path ?? this.request?.assetId ?? hostPath ?? href}`
  })

  readonly size = $derived.by((): MediaSize | null => {
    const key = this.#sizeKey
    return this.#hosted.imageDimensions ?? (this.#loadedSize?.key === key ? this.#loadedSize.size : naturalSizes.get(key) ?? null)
  })

  loaded(image: Element): void {
    const view = image.ownerDocument.defaultView
    if (this.#hosted.imageDimensions || !view || !(image instanceof view.HTMLImageElement)) return
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return
    const size = { width: image.naturalWidth, height: image.naturalHeight }
    rememberNaturalSize(this.#sizeKey, size)
    this.#loadedSize = { key: this.#sizeKey, size }
  }

  readonly isMissing = $derived.by(() =>
    (!!this.#reference().hostPath && this.kind === 'image' && this.#hosted.hasFailed)
    || (this.url !== null && this.url === this.#brokenUrl))

  retry(): Promise<void> {
    return this.#hosted.retry()
  }

  loadFailed(): void {
    const { href } = this.#reference()
    if (isGithubAttachment(href) && this.#triedOtherKindHref !== href) {
      this.#triedOtherKindHref = href
      this.#otherKindHref = href
      return
    }
    this.#otherKindHref = null
    const request = this.request
    if (request?.github && this.url !== request.github.url) {
      githubMediaUrls.refuse(request.serverId, request.github)
      void this.#hosted.reload()
      return
    }
    this.#brokenUrl = this.url
  }
}
