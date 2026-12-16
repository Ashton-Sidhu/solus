import { prArtifactNameError, type PrArtifact } from '@solus/contracts/pr-artifacts'
import type { ResourceAccess } from '../../admission/access-policy'
import { pullRequestArtifactOfWork } from '../../data/works/artifact-page'
import { NO_PULL_REQUEST_ARTIFACTS, type PullRequestArtifact } from '../../providers/types'
import type { SolusServer } from '../server'
import { readableWork } from './folio-handlers'
import { reviewTargetForPr, writePullRequest } from './provider-handlers'

function artifactOf({ number, name, format, author, commitOid, updatedAt }: PullRequestArtifact, viewerLogin: string | null): PrArtifact {
  return {
    number, name, format, author, commitOid, updatedAt,
    isMine: !!author && !!viewerLogin && author.toLowerCase() === viewerLogin.toLowerCase(),
  }
}

export function registerPrArtifactHandlers(server: SolusServer, deps: { resources: ResourceAccess }): void {
  server.register('prListArtifacts', async ([ref]) => {
    const { repo, provider, number } = reviewTargetForPr(ref)
    if (!provider.review.listPullRequestArtifacts) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
    const [artifacts, viewer] = await Promise.all([
      provider.review.listPullRequestArtifacts(repo, number),
      provider.review.getViewer(repo).catch(() => null),
    ])
    return artifacts.map((artifact) => artifactOf(artifact, viewer))
  })

  server.register('prReadArtifact', async ([ref, artifactNumber]) => {
    const { repo, provider, number } = reviewTargetForPr(ref)
    if (!provider.review.readPullRequestArtifact) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
    const [{ artifact, versions }, viewer] = await Promise.all([
      provider.review.readPullRequestArtifact(repo, number, artifactNumber),
      provider.review.getViewer(repo).catch(() => null),
    ])
    return {
      artifact: artifactOf(artifact, viewer),
      version: versions.length ? Math.max(...versions.map((entry) => entry.version)) : null,
      body: artifact.body,
    }
  })

  server.register('prPublishWorkArtifact', async ([ref, { workId, name }], handlerCtx) => {
    const nameError = prArtifactNameError(name)
    if (nameError) throw new Error(nameError)
    const { format, body, blockedResources } = pullRequestArtifactOfWork(await readableWork('prPublishWorkArtifact', handlerCtx, workId))
    return writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, async ({ repo, provider, pullRequest }) => {
      if (!provider.review.publishPullRequestArtifact) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
      const { headSha } = await pullRequest.readFresh()
      const [{ artifact }, viewer] = await Promise.all([
        provider.review.publishPullRequestArtifact(repo, ref.number, { name: name.trim(), format, body, commitOid: headSha }),
        provider.review.getViewer(repo).catch(() => null),
      ])
      return { artifact: artifactOf(artifact, viewer), blockedResources }
    })
  })

  server.register('prDeleteArtifact', async ([ref, name], handlerCtx) => {
    await writePullRequest({ principal: handlerCtx.principal, resources: deps.resources }, ref, ({ repo, provider }) => {
      if (!provider.review.deletePullRequestArtifact) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
      return provider.review.deletePullRequestArtifact(repo, ref.number, name)
    })
  })
}
