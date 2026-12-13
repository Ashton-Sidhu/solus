import { mount, unmount, tick, type ComponentProps, type getAllContexts } from 'svelte'
import type { CodeView, DiffLineAnnotation, FileDiffMetadata } from '@pierre/diffs'
import { workingTreeImagePath } from './working-tree-image'
import type { DiffComment, DiffScope } from '@solus/contracts/types'
import DiffImagePreview from '../DiffImagePreview.svelte'
import type { HostMediaRequest } from '../../../lib/host-media-url.svelte'
import DiffInlineComment from '../DiffInlineComment.svelte'
import DiffThreadComment from '../DiffThreadComment.svelte'
import type { DiffReviewThread } from './interdiff-annotations'
import type { InlineCommentDraft } from '../diff-comment-draft.store.svelte'

export type AnnotationMeta =
  | { kind: 'comment'; comment: DiffComment }
  | { kind: 'thread'; thread: DiffReviewThread; collapsed: boolean }
  | { kind: 'draft' }
  | DiffImageAnnotation

interface DiffImageAnnotation {
  kind: 'image'
  file: FileDiffMetadata
  request: HostMediaRequest
}

type ThreadProps = ComponentProps<typeof DiffThreadComment>
type CommentProps = ComponentProps<typeof DiffInlineComment>
interface AnnotationHostProps {
  onThreadReply: ThreadProps['onReply']
  onThreadResolve: ThreadProps['onToggleResolve']
  onEditComment: CommentProps['onEdit']
  onDeleteComment: CommentProps['onDelete']
  commentsSendWith?: CommentProps['sendsWith']
}
type AnnotationRoot = {
  target: HTMLDivElement
  instance: ReturnType<typeof mount>
} & (
  | { kind: 'thread'; props: ThreadProps }
  | { kind: 'comment'; props: CommentProps }
  | { kind: 'image'; metadata: DiffImageAnnotation }
)

type AnnotationDraft = Pick<InlineCommentDraft, 'filePath' | 'range' | 'editingCommentId'>

const DRAFT_META: Extract<AnnotationMeta, { kind: 'draft' }> = { kind: 'draft' }

export class DiffAnnotations {
  private roots = new Map<string, AnnotationRoot>()
  private metadata = new Map<string, AnnotationMeta>()
  private expandedThreads = new Set<string>()
  private revision = 0
  private paths = new Set<string>()
  private images = new Map<string, DiffImageAnnotation>()

  constructor(
    private context: ReturnType<typeof getAllContexts>,
    private hostProps: () => AnnotationHostProps,
    private remeasure: () => void,
  ) {}

  private setThreadCollapsed = (threadId: string, collapsed: boolean) => {
    if (collapsed) this.expandedThreads.delete(threadId)
    else this.expandedThreads.add(threadId)
    this.remeasure()
  }

  render(metadata: Exclude<AnnotationMeta, { kind: 'draft' }>): HTMLDivElement {
    if (metadata.kind === 'image') {
      const key = `image:${metadata.file.name}`
      const existing = this.roots.get(key)
      if (existing?.kind === 'image' && existing.metadata === metadata) return existing.target
      if (existing) void unmount(existing.instance)
      const target = document.createElement('div')
      this.roots.set(key, { kind: 'image', metadata, target, instance: mount(DiffImagePreview, {
        target, props: { request: metadata.request, label: metadata.file.name },
      }) })
      return target
    }
    const key = metadata.kind === 'thread' ? `thread:${metadata.thread.id}` : `comment:${metadata.comment.id}`
    const existing = this.roots.get(key)
    if (existing) return existing.target
    const target = document.createElement('div')
    const hostProps = this.hostProps()
    if (metadata.kind === 'thread') {
      const props: ThreadProps = $state({
        thread: metadata.thread,
        collapsed: metadata.collapsed,
        onReply: hostProps.onThreadReply,
        onToggleResolve: hostProps.onThreadResolve,
        onSetCollapsed: this.setThreadCollapsed,
      })
      this.roots.set(key, { kind: 'thread', target, props,
        instance: mount(DiffThreadComment, { target, context: this.context, props }) })
    } else {
      const props: CommentProps = $state({
        comment: metadata.comment,
        sendsWith: hostProps.commentsSendWith,
        onEdit: hostProps.onEditComment,
        onDelete: hostProps.onDeleteComment,
      })
      this.roots.set(key, { kind: 'comment', target, props,
        instance: mount(DiffInlineComment, { target, props }) })
    }
    return target
  }

  private commentMetadata(key: string, comment: DiffComment, hostProps: AnnotationHostProps): Extract<AnnotationMeta, { kind: 'comment' }> {
    const previous = this.metadata.get(key)
    const root = this.roots.get(key)
    if (root?.kind === 'comment') {
      root.props.comment = comment
      root.props.sendsWith = hostProps.commentsSendWith
      root.props.onEdit = hostProps.onEditComment
      root.props.onDelete = hostProps.onDeleteComment
    }
    return previous?.kind === 'comment' && previous.comment === comment
      ? previous : { kind: 'comment', comment }
  }

  private threadMetadata(key: string, thread: DiffReviewThread, hostProps: AnnotationHostProps): Extract<AnnotationMeta, { kind: 'thread' }> {
    const collapsed = thread.isResolved && !this.expandedThreads.has(thread.id)
    const previous = this.metadata.get(key)
    const root = this.roots.get(key)
    if (root?.kind === 'thread') {
      root.props.thread = thread
      root.props.collapsed = collapsed
      root.props.onReply = hostProps.onThreadReply
      root.props.onToggleResolve = hostProps.onThreadResolve
    }
    return previous?.kind === 'thread' && previous.thread === thread && previous.collapsed === collapsed
      ? previous : { kind: 'thread', thread, collapsed }
  }

  prepare(files: FileDiffMetadata[], preview?: { scope: DiffScope['kind']; root: string; serverId: string }): void {
    const images = new Map<string, DiffImageAnnotation>()
    this.paths = new Set(files.map((file) => file.name))
    if (preview) {
      const { scope, root, serverId } = preview
      for (const file of files) {
        const path = workingTreeImagePath(scope, root, file)
        if (!path) continue
        const previous = this.images.get(file.name)
        images.set(file.name, previous?.file === file && previous.request.path === path && previous.request.serverId === serverId
          ? previous
          : { kind: 'image', file, request: { serverId, path } })
      }
    }
    this.images = images
  }

  async sync(
    view: CodeView<AnnotationMeta>,
    comments: DiffComment[],
    threads: DiffReviewThread[],
    draft: AnnotationDraft,
  ): Promise<void> {
    const revision = ++this.revision
    const next = new Map<string, DiffLineAnnotation<AnnotationMeta>[]>()
    const liveMetadata = new Map<string, AnnotationMeta>()
    const filePaths = this.paths
    const hostProps = this.hostProps()
    const add = (path: string, annotation: DiffLineAnnotation<AnnotationMeta>) => {
      const list = next.get(path)
      if (list) list.push(annotation)
      else next.set(path, [annotation])
    }
    for (const comment of comments) {
      if (!filePaths.has(comment.filePath) || comment.id === draft.editingCommentId) continue
      const key = `comment:${comment.id}`
      const metadata = this.commentMetadata(key, comment, hostProps)
      liveMetadata.set(key, metadata)
      add(comment.filePath, { side: comment.side === 'old' ? 'deletions' : 'additions', lineNumber: comment.endLine, metadata })
    }
    for (const thread of threads) {
      if (!filePaths.has(thread.filePath) || thread.line == null) continue
      const key = `thread:${thread.id}`
      const metadata = this.threadMetadata(key, thread, hostProps)
      liveMetadata.set(key, metadata)
      add(thread.filePath, { side: thread.side === 'LEFT' ? 'deletions' : 'additions', lineNumber: thread.line, metadata })
    }
    if (draft.filePath && draft.range && filePaths.has(draft.filePath)) {
      add(draft.filePath, { side: draft.range.side === 'old' ? 'deletions' : 'additions', lineNumber: draft.range.endLine, metadata: DRAFT_META })
    }
    for (const [path, metadata] of this.images) {
      liveMetadata.set(`image:${path}`, metadata)
      add(path, { side: 'additions', lineNumber: 0, metadata })
    }
    for (const [key, root] of this.roots) {
      if (liveMetadata.has(key) && (root.kind !== 'image' || liveMetadata.get(key) === root.metadata)) continue
      void unmount(root.instance)
      this.roots.delete(key)
      if (root.kind === 'thread') this.expandedThreads.delete(root.props.thread.id)
    }
    this.metadata = liveMetadata

    await tick()
    if (revision !== this.revision) return
    this.updateFiles(view, filePaths, next)
  }

  private updateFiles(view: CodeView<AnnotationMeta>, paths: ReadonlySet<string>, next: Map<string, DiffLineAnnotation<AnnotationMeta>[]>): void {
    for (const path of paths) {
      const annotations = next.get(path) ?? []
      const item = view.getItem(path)
      if (!item || item.type !== 'diff') continue
      const previous = item.annotations ?? []
      if (previous.length === annotations.length && previous.every((entry, i) =>
        entry.side === annotations[i].side && entry.lineNumber === annotations[i].lineNumber && entry.metadata === annotations[i].metadata)) continue
      item.annotations = annotations
      item.version = (item.version ?? 0) + 1
      view.updateItem(item)
    }
  }

  destroy(): void {
    this.revision++
    for (const root of this.roots.values()) void unmount(root.instance)
    this.roots.clear()
    this.metadata.clear()
    this.expandedThreads.clear()
    this.paths.clear()
    this.images.clear()
  }
}
