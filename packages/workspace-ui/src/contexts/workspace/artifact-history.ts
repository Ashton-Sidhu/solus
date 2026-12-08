import { isArtifactRenderTool } from '@solus/contracts/agent-tools'
import { z } from 'zod'
import type { Message, Work, WorkMeta } from '@solus/contracts/types'
import type { WorksStore } from '../works/works.store.svelte'
import type { DeferredToolInput, WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { resolveArtifactTitle } from '@solus/contracts/work-preview'
import { nextMsgId } from './session.utils'

const updateInput = z.object({ work_id: z.string(), content: z.string().optional(), html_path: z.string().optional(), title: z.string().optional() })

export function workUpdateFromHistory(
  tool: WireSessionLoadMessage,
  result: WireSessionLoadMessage,
  getWork: (workId: string) => Pick<WorkMeta, 'type' | 'title'> | undefined,
  fileBody?: string,
  deferredHtml?: Omit<DeferredToolInput, 'key'>,
): Message | undefined {
  if (result.status === 'error' || tool.toolStatus === 'error' || tool.toolStatus === 'running') return
  try {
    const input = updateInput.parse(JSON.parse(tool.toolInput || '{}'))
    const work = getWork(input.work_id)
    if (result.workUpdateSucceeded && !result.artifactWorkRef && work?.type !== 'artifact') {
      return {
        id: nextMsgId(), role: 'assistant', content: '',
        workRef: { workId: input.work_id, title: input.title ?? work?.title ?? 'Work', workType: work?.type ?? 'doc', contentVersion: result.workContentVersion },
        timestamp: result.timestamp ?? tool.timestamp ?? Date.now(),
      }
    }
    return artifactUpdateMessage(input, tool, result, work, fileBody, deferredHtml)
  } catch { return undefined }
}

function artifactUpdateMessage(
  input: z.infer<typeof updateInput>,
  tool: WireSessionLoadMessage,
  result: WireSessionLoadMessage,
  work: Pick<WorkMeta, 'type' | 'title'> | undefined,
  fileBody?: string,
  deferredHtml?: Omit<DeferredToolInput, 'key'>,
): Message | undefined {
  const html = input.html_path ? fileBody : input.content
  const ref: WireSessionLoadMessage['artifactWorkRef'] = result.artifactWorkRef ?? (work?.type === 'artifact'
    ? { workId: input.work_id, title: input.title ?? resolveArtifactTitle(undefined, html ?? ''), contentVersion: result.workContentVersion }
    : undefined)
  if (!ref || ref.workId !== input.work_id) return
  const historyHtml = html === undefined && input.html_path && ref.contentVersion ? deferredHtml : undefined
  if (html === undefined && !historyHtml) return
  return {
    id: nextMsgId(), role: 'assistant', content: '',
    artifact: historyHtml ? { kind: 'html', historyHtml: { ...historyHtml }, toolId: tool.toolId } : { kind: 'html', html, toolId: tool.toolId },
    workRef: { workId: ref.workId, title: ref.title, workType: 'artifact', contentVersion: ref.contentVersion, layout: ref.layout },
    timestamp: result.timestamp ?? tool.timestamp ?? Date.now(),
  }
}

const htmlPathInput = z.object({ html_path: z.string() })

export async function loadArtifactFileBodies(
  sources: ArtifactHtmlSources,
  history: WireSessionLoadMessage[],
  likelyServerId?: string,
): Promise<Map<string, string>> {
  const results = new Map(history.flatMap((message) =>
    message.role === 'tool_result' && message.toolResultForId ? [[message.toolResultForId, message] as const] : [],
  ))
  const wanted: { toolId: string; workId: string; contentVersion: number }[] = []
  for (const message of history) {
    if (message.role !== 'tool' || !message.toolId || !message.toolInput?.includes('"html_path"')) continue
    if (!isArtifactRenderTool(message.toolName) && !message.toolName?.endsWith('update_work')) continue
    if (!namesHtmlPath(message.toolInput)) continue
    const ref = (results.get(message.toolId) ?? message).artifactWorkRef
    if (!ref?.contentVersion) continue
    wanted.push({ toolId: message.toolId, workId: ref.workId, contentVersion: ref.contentVersion })
  }
  const bodies = new Map<string, string>()
  await Promise.all(wanted.map(async ({ toolId, workId, contentVersion }) => {
    const body = await savedBody(sources, workId, contentVersion, likelyServerId).catch(() => null)
    if (body !== null) bodies.set(toolId, body)
  }))
  return bodies
}

function namesHtmlPath(toolInput: string): boolean {
  try { return htmlPathInput.safeParse(JSON.parse(toolInput)).success } catch { return false }
}

const inputHtml = z.object({ html: z.string() })
const htmlReads = new WeakMap<Message, Promise<void>>()

interface ArtifactHtmlSources {
  currentWork?(workId: string, likelyServerId?: string): Promise<Pick<Work, 'content' | 'contentVersion'> | null>
  bodyAtVersion(workId: string, contentVersion: number, likelyServerId?: string): Promise<string | null>
  apiFor?(serverId: string): Pick<HostApi, 'loadSessionToolInputs'>
}

export function worksArtifactHtmlSources(works: Pick<WorksStore, 'ensureContent' | 'history'>): ArtifactHtmlSources {
  return {
    currentWork: (workId, likelyServerId) => works.ensureContent(workId, 'transcript-artifact', likelyServerId),
    bodyAtVersion: (workId, contentVersion, serverId) => works.history.bodyAtVersion(workId, contentVersion, serverId),
  }
}

async function savedBody(sources: ArtifactHtmlSources, workId: string, contentVersion: number, likelyServerId?: string): Promise<string | null> {
  const current = await sources.currentWork?.(workId, likelyServerId).catch(() => null)
  return current?.contentVersion === contentVersion
    ? current.content
    : sources.bodyAtVersion(workId, contentVersion, likelyServerId)
}

export function loadArtifactHtml(message: Message, sources: ArtifactHtmlSources): Promise<void> {
  const pending = htmlReads.get(message)
  if (pending) return pending
  const ref = message.artifact?.historyHtml
  if (!ref) return Promise.resolve()
  const read = (async () => {
    ref.loading = true
    delete ref.error
    try {
      const version = message.workRef?.contentVersion
      const fromWork = message.workRef && version
        ? await savedBody(sources, message.workRef.workId, version, ref.serverId).catch(() => null)
        : null
      const html = fromWork ?? (ref.key ? await inputHtmlOf({ ...ref, key: ref.key }, sources) : null)
      if (message.artifact?.historyHtml !== ref) return
      if (html === null) {
        ref.error = 'This artifact is no longer available.'
        return
      }
      message.artifact.html = html
      delete message.artifact.historyHtml
    } catch {
      ref.error = 'Could not load this artifact.'
    } finally {
      ref.loading = false
      htmlReads.delete(message)
    }
  })()
  htmlReads.set(message, read)
  return read
}

async function inputHtmlOf(ref: DeferredToolInput, sources: ArtifactHtmlSources): Promise<string | null> {
  const api = sources.apiFor ? sources.apiFor(ref.serverId) : serverConnections.apiFor(ref.serverId)
  const [input] = await api.loadSessionToolInputs({
    sessionId: ref.sessionId, projectPath: ref.projectPath, provider: ref.provider, keys: [ref.key],
  })
  if (!input) return null
  try {
    const parsed = inputHtml.safeParse(JSON.parse(input.toolInput))
    return parsed.success ? parsed.data.html : null
  } catch {
    return null
  }
}
