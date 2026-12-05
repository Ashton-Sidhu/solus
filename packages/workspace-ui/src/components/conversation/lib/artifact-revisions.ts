import { marked } from 'marked'
import type { Message } from '@solus/contracts/types'
import { artifactTitle } from '@solus/contracts/work-preview'
import { fenceIsSettled, fenceRenderMode, isHtmlFence } from './html-block'

export interface ArtifactRevision {
  identity: string
  messageId: string
  html: string
  title: string
  workRef?: Message['workRef']
  pendingHtml?: Message
}

interface FenceArtifact { identity: string; html: string }
const fenceCache = new WeakMap<Message, { content: string; artifacts: FenceArtifact[] }>()

export function fenceArtifactIdentity(info: string | undefined): string | undefined {
  return info?.match(/(?:^|\s)artifact=([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})(?=\s|$)/)?.[1]
}

function identityTitle(identity: string): string {
  const words = identity.replace(/[-_]+/g, ' ').trim()
  return words[0].toUpperCase() + words.slice(1)
}

function fenceArtifacts(message: Message): FenceArtifact[] {
  const cached = fenceCache.get(message)
  if (cached?.content === message.content) return cached.artifacts
  const artifacts: FenceArtifact[] = []
  if (message.content.includes('artifact=')) marked.walkTokens(marked.lexer(message.content), (token) => {
    if (token.type !== 'code' || !isHtmlFence(token.lang) || !fenceIsSettled(token.raw)
      || fenceRenderMode(token.lang, token.text) !== 'block') return
    const identity = fenceArtifactIdentity(token.lang)
    if (identity) artifacts.push({ identity, html: token.text })
  })
  fenceCache.set(message, { content: message.content, artifacts })
  return artifacts
}

export function artifactRevisions(messages: Message[]): ArtifactRevision[] {
  const revisions: ArtifactRevision[] = []
  for (const message of messages) {
    const artifact = message.artifact
    if (artifact?.kind === 'html' && (artifact.html || artifact.historyHtml) && !artifact.streaming && message.workRef) {
      const revision: ArtifactRevision = {
        identity: `work:${message.workRef.workId}`, messageId: message.id, html: artifact.html ?? '',
        title: message.workRef.title, workRef: message.workRef,
      }
      if (artifact.historyHtml) revision.pendingHtml = message
      revisions.push(revision)
    } else if (message.role === 'assistant' && !artifact) {
      for (const fence of fenceArtifacts(message)) revisions.push({
        identity: `fence:${fence.identity}`, messageId: message.id,
        html: fence.html, title: artifactTitle(fence.html) || identityTitle(fence.identity),
      })
    }
  }
  return revisions
}

function sameRevision(a: ArtifactRevision, b: ArtifactRevision): boolean {
  return a.identity === b.identity && a.messageId === b.messageId && a.html === b.html && a.title === b.title
    && a.pendingHtml === b.pendingHtml
}

export function reuseArtifactRevisions(next: ArtifactRevision[], previous: ArtifactRevision[]): ArtifactRevision[] {
  return next.length === previous.length && next.every((revision, index) => sameRevision(revision, previous[index]))
    ? previous
    : next
}

export function artifactRevisionIndex(revisions: ArtifactRevision[]): Map<string, ArtifactRevision[]> {
  const index = new Map<string, ArtifactRevision[]>()
  for (const revision of revisions) {
    const chain = index.get(revision.identity)
    if (chain) chain.push(revision)
    else index.set(revision.identity, [revision])
  }
  return index
}

export function createArtifactRevisionIndexer(): (revisions: ArtifactRevision[]) => Map<string, ArtifactRevision[]> {
  let previous = new Map<string, ArtifactRevision[]>()
  return (revisions) => {
    const next = artifactRevisionIndex(revisions)
    let unchanged = next.size === previous.size
    for (const [identity, revisions] of next) {
      const old = previous.get(identity)
      if (old && old.length === revisions.length && revisions.every((revision, index) => {
        const entry = old[index]
        return entry.messageId === revision.messageId && entry.html === revision.html && entry.title === revision.title
      })) next.set(identity, old)
      else unchanged = false
    }
    if (!unchanged) previous = next
    return previous
  }
}
