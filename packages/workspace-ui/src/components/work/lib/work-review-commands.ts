import { Link, UserCheck } from '@lucide/svelte'
import { sharesStore } from '../../../contexts/sharing/shares.store.svelte'
import { activeSurface, type PaneEntry } from '../../../contexts/workspace/routing/location'
import type { Command } from '../../command-palette/lib/commands'
import type { WorksStore } from '../../../contexts/works/works.store.svelte'
import { toasts } from '../../../lib/toasts'


export function openWorkReview(surface: { worksStore: WorksStore; openWork(workId: string): void }, workId: string): void {
  surface.worksStore.reviews.showReview(workId)
  surface.openWork(workId)
}

export async function copyWorkReviewLink(serverId: string | null, workId: string, title: string): Promise<void> {
  if (!serverId) return
  const resource = { kind: 'work', id: workId } as const
  const url = await sharesStore.reviewLink(serverId, resource)
  if (!url) {
    toasts.info('Share this work into your organization first, then copy its review link.')
    void sharesStore.open({ serverId, resource, title })
    return
  }
  try {
    await navigator.clipboard.writeText(url)
    toasts.success('Review link copied', { description: 'Anyone with the link can comment and review.' })
  } catch {
    toasts.error("Couldn't copy the review link")
  }
}

interface ReviewPaletteSurface {
  worksStore: WorksStore
  openWork(workId: string): void
  router: { panes: readonly PaneEntry[]; focused: PaneEntry }
}

function visibleWorkId(router: ReviewPaletteSurface['router']): string | null {
  for (const pane of [router.focused, ...router.panes]) {
    const ref = activeSurface(pane)
    if (ref?.name === 'work') return ref.params.workId
  }
  return null
}

export function workReviewPaletteCommands(surface: ReviewPaletteSurface): Command[] {
  const commands: Command[] = []
  const workId = visibleWorkId(surface.router)
  if (workId) {
    const title = surface.worksStore.get(workId)?.title ?? 'this work'
    commands.push({
      id: 'work-review',
      label: 'Review this work…',
      group: 'Works',
      icon: UserCheck,
      keywords: ['review', 'reviewer', 'approve', 'request changes', 'request review', 'sign off'],
      run: () => openWorkReview(surface, workId),
    }, {
      id: 'work-review-link',
      label: 'Copy review link',
      group: 'Works',
      icon: Link,
      keywords: ['review', 'link', 'guest', 'external', 'share'],
      run: () => void copyWorkReviewLink(surface.worksStore.hostFor(workId), workId, title),
    })
  }
  const inbox = surface.worksStore.reviews.inbox
  if (inbox.length > 0) {
    commands.push({
      id: 'works-needing-my-review',
      label: `Works that need my review (${inbox.length})`,
      group: 'Works',
      icon: UserCheck,
      keywords: ['review', 'inbox', 'requested', 'waiting'],
      children: inbox.map((item) => ({
        id: `work-review:${item.serverId}:${item.workId}`,
        label: item.title,
        group: 'Needs my review',
        hint: item.requestedBy ? `from ${item.requestedBy.displayName}` : undefined,
        run: () => openWorkReview(surface, item.workId),
      })),
    })
  }
  return commands
}
