import { localApi } from '@solus/client-core/local-api'
import type { PullRequest } from '@solus/contracts/providers'
import { serversStore, type SurfaceContext } from '../../../contexts'
import type { PullRequestsContext } from '../../../contexts/prs/pull-requests.context.svelte'
import { toasts } from '../../../lib/toasts'
import type { PrPageScope } from './pr-page-scope.svelte'
import type { PrReviewTab } from '../../../contexts/prs/pr-view.svelte'
import { qualifiedKeyOf, type QualifiedProjectIndex, qualifiedPrKey, type PrTarget } from './pr-cross-project'
import { showsPrDetailPanel } from './pr-list-loading'
import { prUrlTarget } from './pr-url-project'
import { repositoryContext } from '../../../contexts/prs/linked-pr'
import { serverConnections } from '@solus/client-core/server-connections'
import { isSolusApiId } from '@solus/contracts/uplink'

export function createPrOpener(
  session: SurfaceContext,
  pullRequests: PullRequestsContext,
  pageScope: PrPageScope,
  projects: () => QualifiedProjectIndex,
) {
  const workspace = session.workspace
  const store = pullRequests.projects
  const listView = $derived(pullRequests.view.listView)
  const qualified = $derived(projects())
  const shown = $derived(store.at(pageScope.serverId, pageScope.projectPath))
  const keyOf = $derived(
    pageScope.aggregate ? qualifiedKeyOf(qualified.byPr) : (pr: PullRequest) => String(pr.number),
  )
  let revision = 0

  let aggregateSelectedKey = $state<string | null>(null)
  let aggregateOpenKey = $state<string | null>(null)

  const selectedKey = $derived(
    pageScope.aggregate
      ? aggregateSelectedKey
      : listView.selectedNumber !== null
        ? String(listView.selectedNumber)
        : null,
  )
  let unlistedOpen = $state.raw<{ key: string; pr: PullRequest; target: PrTarget } | null>(null)
  const openKey = $derived(
    pageScope.aggregate
      ? aggregateOpenKey
      : listView.openNumber !== null
        ? String(listView.openNumber)
        : (unlistedOpen?.key ?? null),
  )

  function prByKey(key: string): PullRequest | undefined {
    return pageScope.aggregate
      ? qualified.byKey.get(key)?.pr
      : (shown?.items ?? []).find((pr) => String(pr.number) === key)
  }

  function targetFor(pr: PullRequest): PrTarget | null {
    const owner = pageScope.aggregate ? qualified.byPr.get(pr) : undefined
    if (owner) return { api: owner.api, serverId: owner.serverId, ctx: owner.ctx }
    if (!pageScope.api || !pageScope.serverId) return null
    return { api: pageScope.api, serverId: pageScope.serverId, ctx: pageScope.ctx() }
  }

  const openPr = $derived(
    openKey ? (prByKey(openKey) ?? (unlistedOpen?.key === openKey ? unlistedOpen.pr : null)) : null,
  )
  const openTarget = $derived(
    openPr && unlistedOpen?.pr === openPr ? unlistedOpen.target : openPr ? targetFor(openPr) : null,
  )
  const openPanel = $derived(
    openPr && openTarget && openKey ? { pr: openPr, target: openTarget, key: openKey } : null,
  )

  function close() {
    revision++
    if (pageScope.aggregate) aggregateOpenKey = null
    else listView.openNumber = null
    unlistedOpen = null
  }

  function reset() {
    revision++
    aggregateSelectedKey = null
    aggregateOpenKey = null
    unlistedOpen = null
  }

  function highlight(pr: PullRequest) {
    if (pageScope.aggregate) aggregateSelectedKey = keyOf(pr)
    else listView.selectedNumber = pr.number
  }

  function selectPr(pr: PullRequest, tab?: PrReviewTab) {
    if (!workspace) {
      void localApi.openExternal(pr.url)
      return
    }
    revision++
    const key = keyOf(pr)
    if (pageScope.aggregate) {
      aggregateSelectedKey = key
      aggregateOpenKey = key
    } else {
      listView.selectedNumber = pr.number
      listView.openNumber = pr.number
    }
    pullRequests.view.tab = tab ?? 'activity'
    const target = targetFor(pr)
    if (target && pullRequests.view.tab === 'activity') {
      store.get(target.api, target.serverId, target.ctx).get(pr.number).prefetchActivity()
    }
  }

  function storedPullRequest(pr: PullRequest) {
    const owner = pageScope.aggregate ? qualified.byPr.get(pr) : undefined
    const project = owner ? store.at(owner.serverId, owner.projectRoot) : shown
    return project?.prFor(pr.number) ?? null
  }

  async function openPullRequest(
    target: PrTarget,
    key: string,
    number: number,
    outsideList = false,
    current?: () => boolean,
  ): Promise<void> {
    const listed = prByKey(key)
    if (listed) return selectPr(listed)
    const id = ++revision
    const layer = store.get(target.api, target.serverId, target.ctx).get(number)
    const pr = await layer.loadDetail()
    if (revision !== id || (current && !current())) return
    if (!workspace) return void localApi.openExternal(pr.url)
    unlistedOpen = { key, pr, target }
    if (pageScope.aggregate) aggregateSelectedKey = aggregateOpenKey = key
    else if (outsideList) listView.openNumber = null
    else listView.selectedNumber = listView.openNumber = number
    pullRequests.view.tab = 'activity'
    layer.prefetchActivity()
  }

  async function openStackLayer(from: PullRequest, number: number) {
    const target = targetFor(from)
    const owner = pageScope.aggregate ? qualified.byPr.get(from) : undefined
    if (!target) return
    const key = owner ? qualifiedPrKey(owner.serverId, owner.projectRoot, number) : String(number)
    await openPullRequest(target, key, number).catch(() => toasts.error(`Couldn't open PR #${number}`))
  }

  function resolveUrl(address: string) {
    const isReachable = (serverId: string) =>
      !isSolusApiId(serverId) && serversStore.readinessFor(serverId).readiness === 'ready'
    const host = pullRequests.view.hostFilterId ?? pageScope.serverId
    const memberOptions = pageScope.projectTargets.flatMap((target) =>
      target.repositoryKey
        ? [
            {
              key: target.repositoryKey,
              projectKey: target.projectRoot,
              serverId: target.serverId,
              available: true,
            },
          ]
        : [],
    )
    const { number, url, repository, project } = prUrlTarget(
      address,
      [...memberOptions, ...pageScope.projectOptions],
      isReachable,
      host,
    )
    const serverId =
      project?.serverId ??
      host ??
      pageScope.projectTargets[0]?.serverId ??
      serversStore.servers.find((server) => isReachable(server.id))?.id
    return {
      number,
      url,
      repository,
      project,
      host,
      serverId: serverId && isReachable(serverId) ? serverId : null,
    }
  }

  async function openPrUrl(address: string, current?: () => boolean): Promise<void> {
    const { number, url, repository, project, host, serverId } = resolveUrl(address)
    if (!workspace) return void localApi.openExternal(url)
    if (!serverId) throw new Error('Connect a host to open this pull request.')
    const inCurrentList =
      !pageScope.aggregate && repository === pageScope.pageKey && serverId === pageScope.serverId
    const path = project?.projectKey ?? repository
    const key = inCurrentList ? String(number) : qualifiedPrKey(serverId, path, number)
    const target = {
      api: serverConnections.apiFor(serverId),
      serverId,
      ctx: inCurrentList
        ? pageScope.ctx()
        : project && !pageScope.projectId
          ? session.ctxForDirectory(path)
          : repositoryContext(session.ctx, path),
    }
    try {
      await openPullRequest(
        target,
        key,
        number,
        !inCurrentList,
        () => (!current || current()) && host === (pullRequests.view.hostFilterId ?? pageScope.serverId),
      )
    } catch (error) {
      throw new Error(`Couldn't open PR #${number}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return {
    get selectedKey() {
      return selectedKey
    },
    get panelOpen() {
      return showsPrDetailPanel(openPr !== null, openTarget !== null)
    },
    get openPanel() {
      return openPanel
    },
    close,
    reset,
    highlight,
    selectPr,
    openStackLayer,
    prByKey,
    targetFor,
    storedPullRequest,
    openPrUrl,
  }
}
