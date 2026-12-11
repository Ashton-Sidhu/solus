import type { TaskViewFilters } from '@solus/contracts/task-views'
import type { IssueSourceState } from '@solus/contracts/task-types'
import type { Issue } from '../../contexts/tasks/task.svelte'
import type { ListGroupSpec, ListRowPlace, ListStatusOption } from '../ui/list-page/list-page'
import {
  DEFAULT_TASK_SORT,
  NO_COLUMN_ID,
  boardColumnIdOf,
  buildBoard,
  moveTargetFor,
  sortTasks,
  type BoardColumn,
  type BoardView,
  type TaskSort,
} from './lib/tasks-api'
import { openColumnIds, taskGroups, type TaskRowSpec } from './lib/tasks-list-view'
import {
  matchesTaskQuery,
  sourcesFailure,
  sourcesSyncState,
  taskCountsBySource,
  tasksOfSources,
  withProviderMatches,
  type SourcesFailure,
  type SourcesSyncState,
} from './lib/tasks-page'
import { taskAssigneeChoices } from './lib/assignee-filter'
import type { ProviderTaskSearch } from './lib/provider-search.svelte'

interface TasksPageViewInput {
  tasks: () => Issue[]
  sources: () => IssueSourceState[]
  now: () => number
  runningSessionsFor: (taskId: string) => number
  homeFor: (taskId: string) => string | null
  providerSearch: ProviderTaskSearch
}

export class TasksPageView {
  layout = $state<'list' | 'board'>('list')
  query = $state('')
  sort = $state<TaskSort>(DEFAULT_TASK_SORT)
  involvement = $state<'all' | 'authored' | 'assigned' | 'mentioned'>('all')
  runningOnly = $state(false)
  overdueOnly = $state(false)
  assignee = $state<NonNullable<TaskViewFilters['assignee']> | null>(null)
  assignedOnly = $state(false)
  selectedColumnIds = $state<string[] | null>(null)
  #sourceKey = $state<string | null>(null)

  readonly #input: TasksPageViewInput

  constructor(input: TasksPageViewInput) {
    this.#input = input
  }

  snapshot(): TaskViewFilters {
    return { sourceKey: this.#sourceKey, query: this.query, layout: this.layout, sort: this.sort,
      involvement: this.involvement, runningOnly: this.runningOnly, overdueOnly: this.overdueOnly,
      ...(this.assignee && { assignee: this.assignee }),
      assignedOnly: this.assignedOnly, columnIds: this.selectedColumnIds }
  }

  apply(filters: TaskViewFilters): void {
    this.showSource(filters.sourceKey)
    this.query = filters.query
    this.layout = filters.layout
    this.sort = filters.sort
    this.involvement = filters.involvement
    this.runningOnly = filters.runningOnly
    this.overdueOnly = filters.overdueOnly
    this.assignee = filters.assignee ?? null
    this.assignedOnly = filters.assignedOnly
    this.selectedColumnIds = filters.columnIds === null ? null : [...filters.columnIds]
  }


  readonly source: IssueSourceState | null = $derived.by(
    () => this.#input.sources().find((source) => source.sourceKey === this.#sourceKey) ?? null,
  )

  readonly board: BoardView = $derived(
    this.source ? { kind: 'source', source: this.source } : { kind: 'all' },
  )

  readonly sources: IssueSourceState[] = $derived.by(() => (this.source ? [this.source] : this.#input.sources()))
  readonly failure: SourcesFailure | null = $derived(sourcesFailure(this.sources))
  readonly truncated: boolean = $derived(this.sources.some((source) => source.truncated))
  readonly syncState: SourcesSyncState = $derived(sourcesSyncState(this.sources))

  showSource(sourceKey: string | null): void {
    this.assignee = null
    this.#sourceKey = sourceKey
    this.selectedColumnIds = null
  }


  get boardLayout(): boolean {
    return this.layout === 'board'
  }

  isOverdue = (task: Pick<Issue, 'dueDate' | 'category'>): boolean => {
    if (!task.dueDate || task.category === 'done') return false
    return Date.parse(`${task.dueDate}T23:59:59`) < this.#input.now()
  }

  readonly #matched: Issue[] = $derived.by(() => {
    const { providerSearch } = this.#input
    const sourceKeys = new Set(this.#input.sources().map((source) => source.sourceKey))
    const providerMatches = providerSearch.query === this.query.trim() && providerSearch.involvement === this.involvement ? providerSearch.results : []
    if (this.involvement !== 'all') return tasksOfSources(providerMatches, sourceKeys)
    return tasksOfSources(
      withProviderMatches(
        this.#input.tasks().filter((task) => matchesTaskQuery(task, this.query)),
        providerSearch.query === this.query.trim() ? providerSearch.results : [],
      ),
      sourceKeys,
    )
  })

  readonly searched: Issue[] = $derived(this.#matched.filter((task) => boardColumnIdOf(task, this.board) !== null))

  readonly sourceCounts: Map<string, number> = $derived(taskCountsBySource(this.#matched))
  readonly allSourcesCount: number = $derived(this.#matched.length)

  readonly inView: Issue[] = $derived(this.searched)

  readonly assigneeChoices = $derived(this.inView.flatMap(taskAssigneeChoices))

  readonly columns: BoardColumn<Issue>[] = $derived(buildBoard(this.inView, this.board))
  readonly columnIds: string[] = $derived(this.selectedColumnIds ?? openColumnIds(this.columns))

  readonly visibleTasks: Issue[] = $derived.by(() => {
    let rows = this.inView
    if (!this.boardLayout) {
      rows = rows.filter((task) => this.columnIds.includes(boardColumnIdOf(task, this.board) ?? NO_COLUMN_ID))
    }
    if (this.runningOnly) rows = rows.filter((task) => this.#input.runningSessionsFor(task.id) > 0)
    if (this.overdueOnly) rows = rows.filter(this.isOverdue)
    if (this.assignedOnly) rows = rows.filter((task) => !!task.assignee)
    const selected = this.assignee
    if (selected) rows = rows.filter((task) => taskAssigneeChoices(task).some((person) => person.key === selected.key))
    return sortTasks(rows, this.sort)
  })

  readonly awaitingProvider: boolean = $derived.by(() => this.visibleTasks.length === 0 && this.#input.providerSearch.searching)

  readonly boardUnfiltered: boolean = $derived(
    !this.query.trim() && this.involvement === 'all' && !this.runningOnly && !this.overdueOnly && !this.assignedOnly && !this.assignee,
  )

  readonly filterCounts = $derived.by(() => ({
    running: this.inView.filter((task) => this.#input.runningSessionsFor(task.id) > 0).length,
    overdue: this.inView.filter(this.isOverdue).length,
    assigned: this.inView.filter((task) => !!task.assignee).length,
  }))

  readonly columnOptions: ListStatusOption[] = $derived(
    this.columns.map((column) => ({ value: column.id, label: column.label, count: column.tasks.length })),
  )

  readonly moveOptions: BoardColumn<Issue>[] = $derived(
    this.columns.filter((column) => moveTargetFor(this.board, column.id) !== null),
  )

  readonly truncationNote: string | null = $derived.by(() => {
    if (!this.truncated) return null
    const { providerSearch } = this.#input
    if (providerSearch.searching) return 'searching the provider…'
    if (providerSearch.error) return 'the provider did not answer the search'
    if (providerSearch.query && providerSearch.query === this.query.trim()) return 'searched the provider'
    return 'not every issue is loaded · search reaches the rest'
  })

  clearFilters(): void {
    this.query = ''
    this.clearMenuFilters()
  }

  clearMenuFilters(): void {
    this.involvement = 'all'
    this.runningOnly = false
    this.overdueOnly = false
    this.assignee = null
    this.assignedOnly = false
    this.selectedColumnIds = null
  }


  readonly #showPlaceColumn: boolean = $derived.by(
    () => this.visibleTasks.some((task) => this.#input.homeFor(task.id) !== null),
  )

  #placeFor = (taskId: string): ListRowPlace | undefined => {
    if (!this.#showPlaceColumn) return undefined
    return { project: null, host: this.#input.homeFor(taskId) }
  }

  readonly groups: ListGroupSpec<TaskRowSpec>[] = $derived.by(() =>
    taskGroups(
      buildBoard(this.visibleTasks, this.board),
      this.#input.runningSessionsFor,
      this.#input.now(),
      this.#placeFor,
    ),
  )

  readonly flatVisibleIds: string[] = $derived(
    this.groups.flatMap((group) => group.rows).map((row) => row.key),
  )
}
