import { getContext, setContext } from 'svelte'
import type { ShareResource } from '@solus/contracts/sharing'
import { presenceStore } from '../../../contexts/presence/presence.store.svelte'
import { sharesStore } from '../../../contexts/sharing/shares.store.svelte'
import { SINGLE_READER, type CommentReader } from './thread'

export interface CommentViewer extends CommentReader {
  canModerate: boolean
  canReply: boolean
}

const PLAN_VIEWER: CommentViewer = { ...SINGLE_READER, canModerate: true, canReply: true }

const KEY = Symbol('comment-viewer')

export function setCommentViewer(read: () => CommentViewer): void {
  setContext(KEY, read)
}

export function getCommentViewer(): () => CommentViewer {
  return getContext<(() => CommentViewer) | undefined>(KEY) ?? (() => PLAN_VIEWER)
}

export function workCommentViewer(serverId: string | null, resource: ShareResource): CommentViewer {
  if (!serverId) return PLAN_VIEWER
  const role = sharesStore.listFor(serverId, resource)?.callerRole
  return { userId: presenceStore.currentUserId(serverId), isSingleReader: false, canModerate: role === undefined || role === 'owner', canReply: role !== 'viewer' }
}
