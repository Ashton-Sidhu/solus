import { isArtifactRenderTool } from '@solus/contracts/agent-tools'
import type { AgentId, Message, NormalizedEvent, Session } from '@solus/contracts/types'
import { nextMsgId } from './session.utils'
import type { RouterStore } from './routing/router.store.svelte'
import type { WorksStore } from '../works/works.store.svelte'
import { agentWorkHost } from '../works/agent-work-host'
import { runtime } from '../app/runtime.svelte'
import { artifactHasBody, isPreviewArtifactCall, partialArtifactHtml } from './streaming-artifact'
import { runDirectoryName, runHost } from './run-location'

const PROGRESSIVE_RENDER_MS = 400

interface WorkStreamEntry {
  tempId: string
  msgId: string
  finalized: boolean
}

type WorkCreatedEvent = Extract<NormalizedEvent, { type: 'work_created' }>
type ArtifactCreatedEvent = Extract<NormalizedEvent, { type: 'artifact_created' }>

function isCreateWorkTool(name: string | undefined): boolean {
  return !!name && name.endsWith('create_work')
}

export class WorkStreamTracker {
  private workStreamsBySession = new Map<string, WorkStreamEntry[]>()
  private lastProgressiveTickByTool = new Map<string, number>()

  constructor(
    private worksStore: WorksStore,
    private router: RouterStore,
  ) {}

  beginWorkStream(session: Session, toolName: string | undefined, agentProvider: AgentId): void {
    if (!isCreateWorkTool(toolName)) return
    const tempId = this.worksStore.addProvisional(agentProvider, runDirectoryName(session.run), runHost(session.run))
    const msgId = nextMsgId()
    session.messages.push({
      id: msgId,
      role: 'assistant',
      content: '',
      workRef: { workId: tempId, title: 'Untitled', workType: 'doc' },
      timestamp: Date.now(),
    })
    const entries = this.workStreamsBySession.get(session.id) ?? []
    entries.push({ tempId, msgId, finalized: false })
    this.workStreamsBySession.set(session.id, entries)
  }

  private artifactWorkRef(session: Session, workId: string): Message['workRef'] {
    const previous = session.messages.findLast((message) => message.workRef?.workId === workId && message.artifact)
    const work = this.worksStore.get(workId)
    if (!previous && work?.type !== 'artifact') return undefined
    return { workId, title: previous?.workRef?.title ?? work?.title ?? '', workType: 'artifact' }
  }

  updateStreamingArtifact(session: Session, toolName: string | undefined, toolInput: string, toolId?: string): void {
    if (!toolId) return
    const isUpdate = !!toolName?.endsWith('update_work')
    if (!isArtifactRenderTool(toolName) && !isUpdate) return
    if (!isUpdate && isPreviewArtifactCall(toolInput)) return this.failArtifact(session, toolId)
    if (runtime.isTouchDevice) return
    const now = Date.now()
    const last = this.lastProgressiveTickByTool.get(`${session.id}:${toolId}`) ?? 0
    if (now - last < PROGRESSIVE_RENDER_MS) return

    const html = partialArtifactHtml(toolInput, isUpdate ? 'content' : 'html')
    if (!html || !artifactHasBody(html)) return
    const card = session.messages.find((m) => m.artifact?.toolId === toolId)
    if (card && !card.artifact?.streaming) return

    this.lastProgressiveTickByTool.set(`${session.id}:${toolId}`, now)
    if (card?.artifact) {
      card.artifact.html = html
      return
    }
    const workId = isUpdate ? /"work_id"\s*:\s*"([^"\\]+)"/.exec(toolInput)?.[1] : undefined
    const workRef = workId ? this.artifactWorkRef(session, workId) : undefined
    if (isUpdate && !workRef) return
    session.messages.push({
      id: nextMsgId(), role: 'assistant', content: '', timestamp: Date.now(),
      artifact: { kind: 'html', html, streaming: true, toolId },
      ...(workRef ? { workRef } : {}),
    })
  }

  finalizeWork(session: Session, event: WorkCreatedEvent): void {
    const entries = this.workStreamsBySession.get(session.id)
    const stream = entries?.find((e) => !e.finalized)
    const ownerServerId = agentWorkHost(event.organizationId, runHost(session.run))
    if (stream) {
      stream.finalized = true
      this.worksStore.finalizeProvisional(stream.tempId, event.workId, event.title, event.docType, event.content, ownerServerId)
      if (this.router.params('work')?.workId === stream.tempId) {
        this.router.navigate(
          { name: 'work', params: { workId: event.workId, serverId: ownerServerId } },
          { replace: true },
        )
      }
      const msg = session.messages.find((m) => m.id === stream.msgId)
      if (msg?.workRef) {
        msg.workRef.workId = event.workId
        msg.workRef.title = event.title
        msg.workRef.workType = event.docType
        msg.workRef.contentVersion = 1
      }
    } else {
      this.worksStore.finalizeProvisional(null, event.workId, event.title, event.docType, event.content, ownerServerId)
      session.messages.push({
        id: nextMsgId(),
        role: 'assistant' as const,
        content: '',
        workRef: { workId: event.workId, title: event.title, workType: event.docType, contentVersion: 1 },
        timestamp: Date.now(),
      })
    }
  }

  finalizeArtifact(session: Session, event: ArtifactCreatedEvent): void {
    const workRef = event.workId
      ? { workId: event.workId, title: event.title ?? '', workType: 'artifact' as const, contentVersion: 1 }
      : undefined
    if (workRef && event.html !== undefined) {
      this.worksStore.finalizeProvisional(null, workRef.workId, workRef.title, 'artifact', event.html, agentWorkHost(event.organizationId, runHost(session.run)))
    }

    this.completeArtifactPreview(session, event, workRef)
  }

  private completeArtifactPreview(session: Session, event: ArtifactCreatedEvent, workRef: Message['workRef']): Message {
    this.lastProgressiveTickByTool.delete(`${session.id}:${event.toolId}`)
    const card = event.toolId ? session.messages.find((m) => m.artifact?.toolId === event.toolId) : undefined
    if (card?.artifact && !card.artifact.streaming) return card
    if (card?.artifact) {
      card.artifact.kind = event.kind
      card.artifact.html = event.html
      card.artifact.path = event.path
      card.artifact.streaming = false
      if (workRef) card.workRef = workRef
      return card
    }

    const completed: Message = {
      id: nextMsgId(),
      role: 'assistant' as const,
      content: '',
      artifact: { kind: event.kind, html: event.html, path: event.path },
      workRef,
      timestamp: Date.now(),
    }
    session.messages.push(completed)
    return completed
  }

  failArtifact(session: Session, toolId: string): void {
    this.lastProgressiveTickByTool.delete(`${session.id}:${toolId}`)
    const index = session.messages.findIndex((message) =>
      message.artifact?.toolId === toolId && message.artifact.streaming,
    )
    if (index !== -1) session.messages.splice(index, 1)
  }

  updateWork(session: Session, event: Extract<NormalizedEvent, { type: 'work_updated' }>): void {
    const saved = this.worksStore.get(event.workId)
    const artifactRef = this.artifactWorkRef(session, event.workId)
    const title = event.title || saved?.title || artifactRef?.title || ''
    const isStale = session.messages.some((message) => message.workRef?.workId === event.workId
      && message.artifact?.updatedAt && message.artifact.updatedAt >= event.updatedAt)
    if (isStale) {
      if (event.toolId) this.failArtifact(session, event.toolId)
      return
    }
    if (event.docType !== 'artifact' && !artifactRef) {
      session.messages.push({
        id: nextMsgId(), role: 'assistant', content: '',
        workRef: { workId: event.workId, title, workType: saved?.type ?? event.docType, contentVersion: event.contentVersion },
        timestamp: Date.now(),
      })
      return
    }
    const completed = this.completeArtifactPreview(session, {
      type: 'artifact_created', kind: 'html', html: event.content,
      workId: event.workId, title, toolId: event.toolId,
    }, { workId: event.workId, title, workType: 'artifact', contentVersion: event.contentVersion })
    if (completed.artifact) completed.artifact.updatedAt = event.updatedAt
  }

  sweep(session: Session): void {
    for (const key of this.lastProgressiveTickByTool.keys()) {
      if (key.startsWith(`${session.id}:`)) this.lastProgressiveTickByTool.delete(key)
    }
    for (let i = session.messages.length - 1; i >= 0; i--) {
      const artifact = session.messages[i].artifact
      if (artifact?.streaming) session.messages.splice(i, 1)
    }
    const entries = this.workStreamsBySession.get(session.id)
    if (!entries) return
    for (const entry of entries) {
      if (entry.finalized) continue
      this.worksStore.removeProvisional(entry.tempId)
      const idx = session.messages.findIndex((m) => m.id === entry.msgId)
      if (idx !== -1) session.messages.splice(idx, 1)
    }
    this.workStreamsBySession.delete(session.id)
  }
}
