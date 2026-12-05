import { repositoryOfScope } from '../../../contexts/prs/linked-pr'
import type { PrChoice } from './sidebar-rows'

export function prOpenTarget(choice: PrChoice) {
  return {
    number: choice.number,
    title: choice.pullRequest?.title || choice.title,
    url: choice.url || choice.pullRequest?.url || null,
    expectedRepo: choice.pullRequest?.baseRepo ?? repositoryOfScope(choice.targetScope) ?? undefined,
  }
}
