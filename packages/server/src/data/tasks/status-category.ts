import type { IssueStatusCategory } from '@solus/contracts/task-sources'


export function jiraStatusCategory(statusCategoryKey: string): IssueStatusCategory {
  if (statusCategoryKey === 'done') return 'done'
  if (statusCategoryKey === 'indeterminate') return 'active'
  return 'open'
}

export function githubIssueCategory(state: 'OPEN' | 'CLOSED'): IssueStatusCategory {
  return state === 'CLOSED' ? 'done' : 'open'
}

const DONE_OPTION = /\b(done|complete|completed|closed|shipped|merged|released)\b/i
const ACTIVE_OPTION = /\b(in[\s_-]?progress|in[\s_-]?review|review|doing|started|active)\b/i

export function githubProjectOptionCategory(optionName: string): IssueStatusCategory {
  if (DONE_OPTION.test(optionName)) return 'done'
  if (ACTIVE_OPTION.test(optionName)) return 'active'
  return 'open'
}

export function taskCategory(state: IssueStatusCategory, columns: readonly IssueStatusCategory[]): IssueStatusCategory {
  if (state === 'done') return 'done'
  if (state === 'active' || columns.includes('active')) return 'active'
  return 'open'
}
