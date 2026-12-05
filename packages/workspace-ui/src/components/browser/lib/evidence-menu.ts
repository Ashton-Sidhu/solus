import TaskIcon from '../../ui/TaskIcon.svelte'
import { Camera } from '@lucide/svelte'
import { GitPullRequestIcon } from '../../ui/octicons'
import type { BrowserEvidenceOptions, BrowserEvidenceTarget } from '@solus/contracts/browser-types'
import type { Issue } from '@solus/contracts/task-types'


type EvidenceIcon = typeof Camera

export interface EvidenceChoice {
  id: string
  label: string
  detail?: string
  icon: EvidenceIcon
  target?: BrowserEvidenceTarget
}

export function attachableTasks<T extends Pick<Issue, 'category'>>(tasks: readonly T[]): T[] {
  return tasks.filter((task) => task.category !== 'done')
}

export function evidenceChoices(
  options: BrowserEvidenceOptions,
  tasks: Issue[],
  cwd: string | undefined,
): EvidenceChoice[] {
  const choices: EvidenceChoice[] = [
    { id: 'store', label: 'Capture only', icon: Camera },
  ]
  const checkout = options.worktreePath ?? cwd
  if (options.pullRequest && checkout) {
    choices.push({
      id: `pr-${options.pullRequest.number}`,
      label: `Pull request #${options.pullRequest.number}`,
      detail: options.branch,
      icon: GitPullRequestIcon,
      target: { kind: 'pr', number: options.pullRequest.number, cwd: checkout },
    })
  }
  for (const task of tasks) {
    choices.push({
      id: `task-${task.id}`,
      label: task.title,
      detail: task.state.name,
      icon: TaskIcon,
      target: { kind: 'task', issueId: task.id },
    })
  }
  return choices
}
