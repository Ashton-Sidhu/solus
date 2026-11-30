import { repositoryOfScope } from '../../../contexts/prs/linked-pr'
import type { PrChoice } from './sidebar-rows'

/** What the PR pane opens for a session's pull request choice. Its link or
 *  its repository says where it opens; the caller adds only the host. A
 *  choice with no link still opens, but has no page to fall back to. */
export function prOpenTarget(choice: PrChoice) {
  return {
    number: choice.number,
    title: choice.pullRequest?.title || choice.title,
    url: choice.url || choice.pullRequest?.url || null,
    expectedRepo: choice.pullRequest?.baseRepo ?? repositoryOfScope(choice.targetScope) ?? undefined,
  }
}
