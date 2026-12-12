import type { DiffScope } from '@solus/contracts/types'
import type { RouteParams } from '../routing/route-registry'

export class WindowPanes {
  files = $state.raw<RouteParams['files'] | null>(null)
  review = $state.raw<RouteParams['review'] | null>(null)
  active = $state<'files' | 'review' | null>(null)
  maximized = $state(false)
  terminalOpen = $state(false)
  terminalVisible = $state(false)
  focus = $state<'chat' | 'files' | 'review' | 'terminal'>('chat')
  focusEpoch = $state(0)
  navigationEpoch = $state(0)

  reset(): void {
    this.files = this.review = this.active = null
    this.terminalOpen = this.terminalVisible = this.maximized = false
    this.focus = 'chat'
  }

  select(target: WindowPanes['focus']): void {
    if (target === 'terminal') {
      this.terminalOpen = this.terminalVisible = true
    } else if (target !== 'chat') {
      this.active = target
    }
    if (target === 'chat' || target === 'terminal') this.maximized = false
    this.focus = target
    this.focusEpoch++
  }

  showFiles(params: RouteParams['files']): void {
    this.files = params
    this.select('files')
  }

  showDiff(params: RouteParams['review']): void {
    this.review = params
    this.navigationEpoch++
    this.select('review')
  }

  selectScope(scope?: DiffScope): void {
    if (!this.review) return
    const { filePath: _path, ...rest } = this.review
    if (rest.view === 'guide' && (scope?.kind === 'session' || scope?.kind === 'turn')) rest.view = 'diff'
    this.review = { ...rest, scope }
  }

  hidePane(): void {
    this.active = null
    this.select('chat')
  }

  hideTerminal(): void {
    this.terminalVisible = false
    this.select('chat')
  }
}
