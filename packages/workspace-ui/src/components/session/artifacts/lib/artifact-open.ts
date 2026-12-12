import type { SessionArtifact } from '@solus/contracts/session-artifacts'
import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import type { WorkspaceContext } from '../../../../contexts/workspace/workspace.context.svelte'
import { projectRoot } from '../../../../contexts/workspace/run-location'
import { recentArtifactKey } from '@solus/client-core/recent-artifacts'
import { personHistoryStore } from '../../../../contexts/person-history/person-history.store.svelte'
import { fileRouteParams } from './artifact-list'

type ArtifactOpener = Pick<WorkspaceContext, 'router' | 'prReview' | 'goToTask' | 'sessions' | 'ctx' | 'ctxForDirectory' | 'serverIdForSession'>

export function openArtifact(
  workspace: ArtifactOpener,
  artifact: SessionArtifact,
  ownerSessionId: string,
  serverId = workspace.serverIdForSession(ownerSessionId),
): void {
  personHistoryStore.record(recentArtifactKey(artifact))
  const root = projectRoot(workspace.sessions.byId[ownerSessionId]?.run)
  switch (artifact.kind) {
    case 'pull-request': {
      const { link } = artifact
      void workspace.prReview.openPullRequest(
        {
          number: link.number,
          title: link.title || undefined,
          url: link.url,
          expectedRepo: parseGitHubPullRequestUrl(link.url)?.baseRepo,
        },
        { ctx: root ? workspace.ctxForDirectory(root) : workspace.ctx, serverId, via: 'click' },
      )
      return
    }
    case 'issue':
      workspace.goToTask(artifact.link.issueId, 'click')
      return
    case 'work':
      workspace.router.navigate({ name: 'work', params: { workId: artifact.workId, serverId } })
      return
    case 'file':
    case 'image':
      workspace.router.navigate({
        name: 'files',
        params: { ...fileRouteParams(artifact, serverId, root), sessionId: ownerSessionId },
      })
      return
    case 'automation':
      workspace.router.navigate({
        name: 'automation',
        params: { automationId: artifact.automationId, serverId },
      })
      return
    case 'app':
      workspace.router.navigate(
        { name: 'app', params: { slug: artifact.slug, serverId } },
        { target: 'companion' },
      )
  }
}
