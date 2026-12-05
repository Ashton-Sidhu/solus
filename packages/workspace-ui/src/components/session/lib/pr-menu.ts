import type { PrChoice } from './sidebar-rows'
import { titleWithoutPrRef } from '../../tasks/task-page/lib/task-prs'

export function prMenuTitle(choice: PrChoice): string {
  return titleWithoutPrRef(
    (choice.pullRequest?.title || choice.title).trim(),
    `#${choice.number}`,
  ) || 'Pull request'
}
