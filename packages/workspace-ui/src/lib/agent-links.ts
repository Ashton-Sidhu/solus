import { planKey } from '@solus/contracts/types'
import { parsePullRequestHref } from '@solus/contracts/providers'
import type { RouteRef } from '../contexts/workspace/routing/route-registry'

/**
 * The `plan://` / `work://` / `pr://` / `task://` links an agent writes into its output,
 * read as routes. One vocabulary from here on: the palette, a notification
 * click, and a link in a transcript all end up at the same `openRoute`.
 *
 * Total — an href that names no destination returns null, and the caller falls
 * back to opening it externally.
 */
/** A task or an automation, named by its id. */
function recordRoute(href: string, params: URLSearchParams, serverId?: string): RouteRef | null {
  if (href.startsWith('task://')) {
    const taskId = params.get('taskId') ?? ''
    return taskId ? { name: 'task', params: { taskId, serverId } } : null
  }
  const automationId = params.get('automationId') ?? ''
  return automationId ? { name: 'automation', params: { automationId, serverId } } : null
}

export function routeForHref(
  href: string,
  opts: { title?: string; serverId?: string } = {},
): RouteRef | null {
  if (!/^(plan|work|pr|task|automation):\/\//i.test(href) && !/^https:\/\/github\.com\//i.test(href)) return null
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  const params = url.searchParams

  if (url.protocol === 'https:') {
    const pr = parsePullRequestHref(href)
    if (!pr?.baseRepo) return null
    return {
      name: 'prReview',
      params: {
        number: pr.number,
        title: opts.title,
        expectedRepo: pr.baseRepo,
      },
    }
  }

  if (href.startsWith('plan://')) {
    const sessionId = params.get('sessionId') ?? ''
    const planToolUseId = params.get('planToolUseId') ?? ''
    const planId = params.get('planId') || (sessionId && planToolUseId ? planKey(sessionId, planToolUseId) : '')
    // A plan link in a transcript names that transcript's plan: the plan lives
    // on the host that wrote it, which the caller passes as the link's origin.
    return planId ? { name: 'plan', params: { planId, serverId: opts.serverId } } : null
  }

  if (href.startsWith('work://')) {
    const workId = params.get('workId') ?? ''
    return workId ? { name: 'work', params: { workId, serverId: opts.serverId } } : null
  }

  if (/^(task|automation):\/\//i.test(href)) return recordRoute(href, params, opts.serverId)

  // A pull request of another folder of the session opens from that folder,
  // on the transcript's host, and must be the repository the link names.
  const pr = parsePullRequestHref(href)
  if (!pr) return null
  return {
    name: 'prReview',
    params: {
      number: pr.number,
      title: opts.title,
      ...(pr.cwd && { cwd: pr.cwd, serverId: opts.serverId }),
      ...(pr.baseRepo && { expectedRepo: pr.baseRepo }),
    },
  }
}
