
export function isAppFullscreenElement(element: { tagName: string } | null): boolean {
  return element !== null && element.tagName !== 'WEBVIEW'
}

export class HtmlFullscreen {
  #owned = false
  #leaving = false

  request(fullscreen: boolean, windowIsFullScreen: boolean): boolean | null {
    if (fullscreen) {
      if (this.#owned || (windowIsFullScreen && !this.#leaving)) return null
      this.#owned = true
      return true
    }
    if (!this.#owned) return null
    this.#owned = false
    this.#leaving = windowIsFullScreen
    return false
  }

  windowLeftFullScreen(): void {
    if (!this.#leaving) this.#owned = false
    this.#leaving = false
  }
}
