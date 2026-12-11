import type { ReviewDecision } from '@solus/contracts/notifications'
import type { NotificationAction, SubjectModule } from './subject-module'

const REVIEW_VERBS = {
  approved: 'approved',
  changes_requested: 'requested changes',
  commented: 'reviewed',
} satisfies Record<ReviewDecision, string>

function withWatcher(headline: string, { agentWatches }: { agentWatches: boolean }): string {
  return agentWatches ? `${headline} · an agent watches` : headline
}

export const pullRequestSubject: SubjectModule<'pull-request'> = {
  target: ({ subject }) => subject,
  headline({ facts }) {
    switch (facts.kind) {
      case 'pr.assigned': return 'Assigned to you'
      case 'pr.review_requested': return 'Review requested'
      case 'pr.checks_failed': return withWatcher('Checks failed', facts)
      case 'pr.conflicted': return withWatcher('Conflicts with the base branch', facts)
      case 'pr.ready_to_merge': return withWatcher('Ready to merge', facts)
      case 'pr.review_received': return withWatcher(`${facts.author} ${REVIEW_VERBS[facts.decision]}`, facts)
      case 'pr.commented': return `${facts.author} commented`
      case 'pr.merged': return 'Merged'
      case 'pr.closed': return 'Closed without a merge'
      case 'pr.guide_ready': return facts.status === 'ready' ? 'Guide ready' : 'Guide failed'
      case 'pr.lens_ready': {
        const lens = facts.lens ? `Lens “${facts.lens}”` : 'Lens'
        return facts.status === 'ready' ? `${lens} ready` : `${lens} failed`
      }
    }
  },
  actions({ ask }, live) {
    if (!live) return []
    const { approve, merge, updateBranch } = live
    const actions: NotificationAction[] = []
    if (merge) actions.push({ id: 'merge', label: merge.label, confirm: merge.confirm, run: merge.run })
    if (updateBranch) actions.push({ id: 'update-branch', label: 'Update branch', run: updateBranch })
    const review: NotificationAction[] = approve ? [{ id: 'approve', label: 'Approve', run: approve }] : []
    if (ask?.facts.kind === 'pr.review_requested') actions.unshift(...review)
    else actions.push(...review)
    if (actions[0]) actions[0].primary = true
    if (live.generateGuide) actions.push({ id: 'generate-guide', label: 'Generate guide', run: live.generateGuide })
    return actions
  },
}
