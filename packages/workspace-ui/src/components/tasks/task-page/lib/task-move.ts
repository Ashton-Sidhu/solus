import type { Issue, IssueMoveTarget, IssueSourceState, IssueState, IssueStatusOptions } from '@solus/contracts/task-types'
import type { IssueStatusCategory } from '@solus/contracts/task-sources'
import { CATEGORY_META, TASK_CATEGORIES, taskPlacementLabels } from '../../lib/tasks-api'

export interface TaskMoveOption {
  id: string
  label: string
  category: IssueStatusCategory
  current: boolean
  target: IssueMoveTarget
}

export interface TaskMoveGroup {
  id: string
  label: string | null
  options: TaskMoveOption[]
}

export function taskMoveGroups(
  task: Pick<Issue, 'category' | 'placements'> & { state?: IssueState },
  sourceByKey: ReadonlyMap<string, Pick<IssueSourceState, 'label' | 'columns'> & Partial<Pick<IssueSourceState, 'source'>>>,
  statusOptions?: IssueStatusOptions,
): TaskMoveGroup[] {
  const groups = taskPlacementLabels(task, sourceByKey)
    .filter((placement) => placement.columns.length > 0 &&
      !(statusOptions && sourceByKey.get(placement.sourceKey)?.source?.kind === 'github-repo'))
    .map((placement): TaskMoveGroup => ({
      id: placement.sourceKey,
      label: placement.sourceLabel,
      options: placement.columns.map((column) => ({
        id: `${placement.sourceKey}:${column.id}`,
        label: column.name,
        category: column.category,
        current: column.id === placement.columnId,
        target: { sourceKey: placement.sourceKey, columnId: column.id },
      })),
    }))
  if (statusOptions?.canSetStatus) {
    groups.unshift({
      id: 'issue-status',
      label: 'Issue status',
      options: statusOptions.columns.map((column) => ({
        id: column.id,
        label: column.name,
        category: column.category,
        current: column.id === task.state?.id,
        target: { statusId: column.id },
      })),
    })
  }
  if (groups.length || statusOptions) return groups
  return [{
    id: 'categories',
    label: null,
    options: TASK_CATEGORIES.map((category) => ({
      id: category,
      label: CATEGORY_META[category].label,
      category,
      current: category === task.category,
      target: { category },
    })),
  }]
}
