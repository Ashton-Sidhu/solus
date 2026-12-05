import { isRecordResultType, listsSessions, listsTasks, PICKER_RESULT_LABELS, type PickerResultType } from './picker-result-types'

export interface PickerEmptyState {
  type: PickerResultType
  query: string
  scopeLabel: string | null
  tasksLoading: boolean
  everySession: { loading: boolean; error: string | null; asked: number | null; passedOver: number }
  sessionSearch: { loading: boolean; hasErrors: boolean; indexing: boolean }
  worksLoading: boolean
  automationsLoading: boolean
  pullRequests: { loading: boolean; error: string | null; projectCount: number }
}

function recordEmptyMessage(state: PickerEmptyState, where: string): string {
  const query = state.query.trim()
  const { type } = state
  if (type === 'pullRequests') {
    if (state.pullRequests.error) return `Could not read pull requests: ${state.pullRequests.error}`
    if (state.pullRequests.projectCount === 0) return `No connected host has a repository to read pull requests from${where}`
    return query ? `No pull requests match “${query}”${where}` : `No open pull requests${where}`
  }
  const noun = PICKER_RESULT_LABELS[type].toLowerCase()
  const scope = type === 'projects' ? '' : where
  return query ? `No ${noun} match “${query}”${scope}` : `No ${noun}${scope} yet`
}

function sessionsIncompleteMessage(state: PickerEmptyState): string | null {
  const { everySession, sessionSearch } = state
  if (state.query.trim()) {
    if (sessionSearch.hasErrors) return 'Search incomplete: not every host answered'
    return sessionSearch.indexing ? 'Indexing sessions… Search again in a moment' : null
  }
  if (everySession.error) return `Could not read sessions: ${everySession.error}`
  if (everySession.asked === 0) return 'No host to read sessions from'
  if (everySession.asked && everySession.passedOver === everySession.asked) {
    return `No connected host has a checkout of ${state.scopeLabel ?? 'this project'}`
  }
  return null
}

export function pickerListLoading(state: PickerEmptyState): boolean {
  const { type } = state
  const hasQuery = !!state.query.trim()
  if (type === 'works') return state.worksLoading
  if (type === 'automations') return state.automationsLoading
  if (type === 'pullRequests') return state.pullRequests.loading
  if (type === 'projects') return false
  if (listsTasks(type) && (type === 'tasks' || hasQuery) && state.tasksLoading) return true
  if (listsSessions(type) && (hasQuery ? state.sessionSearch.loading : state.everySession.loading)) return true
  if (type !== 'all') return false
  return state.worksLoading || (hasQuery && (state.automationsLoading || state.pullRequests.loading))
}

export function pickerEmptyMessage(state: PickerEmptyState): string {
  const { type } = state
  const query = state.query.trim()
  const where = state.scopeLabel ? ` in ${state.scopeLabel}` : ''
  if (isRecordResultType(type)) return recordEmptyMessage(state, where)
  const incomplete = listsSessions(type) ? sessionsIncompleteMessage(state) : null
  if (incomplete) return incomplete
  if (type === 'sessions') return query ? `No sessions match “${query}”${where}` : `No sessions${where} yet`
  if (type === 'tasks') return query ? `No tasks match “${query}”${where}` : `No tasks${where} yet`
  return query ? `Nothing matches “${query}”${where}` : `No recent sessions or works${where} yet`
}
