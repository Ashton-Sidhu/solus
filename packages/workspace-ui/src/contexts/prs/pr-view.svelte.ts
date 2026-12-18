





import type { IpcContext } from '@solus/contracts/types'
import { emptyListView, type PrListView } from '../../components/prs/lib/prs-list-view'
import { readPrListPreferences } from '../../components/prs/lib/pr-list-memory'

function restoredListView(): PrListView {
  return { ...emptyListView(), ...readPrListPreferences() }
}

export type PrReviewTab = 'activity' | 'map' | 'guide' | 'lens' | 'artifacts' | 'diff'

export class PrView {
  hostFilterId = $state<string | null>(null)
  projectId = $state<string | null>(null)
  activeProjectKey = $state('')

  listView = $state<PrListView>(restoredListView())

  listOrder = $state<number[]>([])

  resetListView(): void {
    this.listView = restoredListView()
    this.listOrder = []
  }

  tab = $state<PrReviewTab>('guide')

  reviewModeNumbers = $state<number[]>([])
  reviewModeContext = $state<IpcContext | null>(null)
  reviewModeServerId = $state<string | null>(null)

  beginReviewMode(numbers: number[], ctx: IpcContext, serverId: string): void {
    this.reviewModeNumbers.splice(0, this.reviewModeNumbers.length, ...numbers)
    this.reviewModeContext = ctx
    this.reviewModeServerId = serverId
  }
}
