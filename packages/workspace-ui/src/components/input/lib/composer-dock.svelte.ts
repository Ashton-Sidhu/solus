import { resolveComposerInset } from './composer-collapse'
import {
  COMPOSER_COLLAPSED_ATTRIBUTE,
  COMPOSER_FOLD_DURATION_MS,
  COMPOSER_FOLD_EASING,
  COMPOSER_SURFACE_ATTRIBUTE,
} from './composer-fold'

export class ComposerDock {
  inset = $state(0)
  height = $state(0)
  hasMeasured = $state(false)

  observe(dock: HTMLElement): () => void {
    const measure = () => {
      const dockHeight = dock.getBoundingClientRect().height
      if (dockHeight <= 0) return
      this.height = dockHeight
      this.inset = resolveComposerInset({
        currentInset: this.inset,
        dockHeight,
        collapsed:
          dock.querySelector(`[${COMPOSER_SURFACE_ATTRIBUTE}][${COMPOSER_COLLAPSED_ATTRIBUTE}]`) !== null,
      })
      if (!this.hasMeasured) {
        requestAnimationFrame(() => {
          this.hasMeasured = true
        })
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(dock)
    return () => observer.disconnect()
  }

  columnStyle(dockVisible: boolean): string {
    const inset = dockVisible ? this.inset : 0
    const height = dockVisible ? this.height : 0
    const duration = this.hasMeasured ? COMPOSER_FOLD_DURATION_MS : 0
    return `--solus-composer-inset:${inset}px;--solus-composer-height:${height}px;--solus-composer-fold-duration:${duration}ms;--solus-composer-fold-easing:${COMPOSER_FOLD_EASING}`
  }
}
