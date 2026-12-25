import { workspaceToolContext } from '../../../data/workspace/tool-context'
import { workRecord } from '@solus/contracts/solus-api/records'
import { SolusApiError } from '../../../admission/workspace-error'
import { z } from 'zod'
import { loadWorkAnnotations } from '../../../data/works/work-annotations'
import { formatOpenThreads } from '../../../annotations/comment-tools'
import { serializeWorkEmbed } from '@solus/contracts/work-embed'
import { mentionsAsText, restoreMentions } from '@solus/contracts/mentions'
import type { AgentId, WorkType } from '@solus/contracts/types'
import type { WorkspaceCreateWork, WorkspaceRecordHome } from '@solus/contracts/solus-api'
import { createLogger } from '../../../logger'
import type { AgentTool } from './agent-tool'
import { resolveHomePath } from '../../../platform/paths'
import { readWorkFile, turnImages } from './work-file'
import { previewArtifactHtml, saveCheckPreview } from '../../../data/works/artifact-preview'
import { artifactLayoutStore } from '../../../data/works/artifact-layout'
import type { ArtifactLayout } from '@solus/contracts/artifact-page'
import { ANY_ORGANIZATION } from '../../../admission/principal'
import { randomUUID } from 'node:crypto'
import {
  applyWorkOpToForeignTask,
  foreignLinkedItemFor,
  foreignLinkedItemsFor,
  foreignTaskIdFor,
} from '../../../data/tasks/foreign-tasks'
import { recordOutboxOp, WAITING_WRITE_NOTE } from '../../../sync/outbox/outbox-store'
import { actorFor } from '../../../admission/actor'
import { requireToolPrincipal } from '../../../admission/workspace-tool-authority'

import type { WorkCreateOpPayload, WorkUpdateOpPayload } from '@solus/contracts/outbox-types'

const log = createLogger('folio', 'work-tools.ts')


type WorkOwner = { organizationId: string | null }

function organizationOf(home: WorkspaceRecordHome): string | null {
  return home.kind === 'organization' ? home.organizationId : null
}

export interface WorkUpdatedPayload extends WorkOwner {
  contentVersion: number
  workId: string
  title: string
  docType: WorkType
  content: string
  updatedAt: string
  layout?: ArtifactLayout
}

export type OnWorkUpdated = (work: WorkUpdatedPayload) => void

export interface WorkCreatedPayload extends WorkOwner {
  workId: string
  title: string
  docType: WorkType
  content: string
}

export type OnWorkCreated = (work: WorkCreatedPayload) => void

export interface WorkCreateCtx {
  sessionId: string | undefined
  agentProvider: AgentId
  cwd: string
}

export interface WorkToolDeps {
  onWorkUpdated?: OnWorkUpdated
  onWorkCreated?: OnWorkCreated
  ctx?: WorkCreateCtx
  preview?: typeof previewArtifactHtml
}

async function savedArtifactLayout(workId: string, contentVersion: number, html: string, deps: WorkToolDeps): Promise<ArtifactLayout | undefined> {
  return artifactLayoutStore.keepVersionLayout(workId, contentVersion, await saveCheckPreview(html, turnImages(deps.ctx), deps.preview))
}


const readWorkFields = {
  work_id: z.string().describe('The id of the work to read (from list_works).'),
}

const listWorksFields = {
  cursor: z.string().max(2048).optional().describe('Continue an open-work listing with its next cursor.'),
  query: z.string().optional().describe('Full-text query to match against work titles and content. Omit it to list every open work.'),
  type: z.enum(['doc', 'slides', 'artifact', 'any']).default('any').describe("Restrict a search to one kind of work. Defaults to 'any'; ignored when listing."),
  limit: z.number().int().min(1).default(10).describe('Maximum search results to return. Defaults to 10, at most 20 (larger values return 20); ignored when listing.'),
}

const markdownPathField = z.string().optional().describe('Path to a .md file on this host to use as the content, relative to your working directory.')

const updateWorkFields = {
  work_id: z.string().describe('The id of the work to update (from list_works).'),
  content: z.string().optional().describe('The full new content. Replaces the existing content.'),
  markdown_path: markdownPathField,
  html_path: z.string().optional().describe('Artifacts only: path to a self-contained .html file on this host, relative to your working directory.'),
  title: z.string().optional().describe('Optional new title for the work.'),
  expected_content_version: z.number().int().min(0).describe('The content_version read_work returned.'),
}

const createWorkFields = {
  title: z.string().describe('A short, human-readable title for the work.'),
  doc_type: z.enum(['doc', 'slides']).describe(
    "The kind of work: 'doc' (markdown document) or 'slides' (slide deck).",
  ),
  content: z.string().optional().describe('The full content as markdown. Pass this or markdown_path.'),
  markdown_path: markdownPathField,
}

const LIST_DESC =
  "Find the user's works — documents, slide decks, HTML artifacts. Pass `query` to search titles AND content: reach for this WHENEVER the user refers to an artifact that already exists — 'that doc', 'the deck about X', 'the diagram we drew', 'update the spec' — rather than answering from memory. Omit `query` to list every work open in Solus with its id, title, type and last-updated time. Either way each result carries the work's id; take that id and call read_work to load the full content before you revise it with update_work."
const READ_DESC =
  'Read the full current content of a work by id, including any edits the user made manually, and its content_version. Always call this before update_work so you revise the latest version, and pass that content_version to update_work as expected_content_version.'
const CREATE_DESC = [
  'Create a NEW durable document or slide deck the user will keep, export, or hand off. It streams into a card in the conversation.',
  'Not for routine answers, reviews, analyses, comparisons, or plans: those go inline in your reply. When in doubt, answer inline. Never write a work as a fenced code block in your reply. To revise an existing work, call read_work then update_work; never create a duplicate.',
  'Pass the markdown as content or, for a file you already wrote, its path as markdown_path, so the text does not pass through your output.',
  'For an architecture, system, data-flow, or ER view, call render_artifact and embed the token it returns. To embed an artifact, put the token list_works or read_work prints on its own line: [<title>](work://embed?workId=<work_id>&type=artifact). A standalone work://embed link or a ```html fence in existing content is a live render: keep it unless the user asks to remove it.',
].join('\n')
const UPDATE_DESC = [
  'Replace the content, and optionally the title, of an existing work by id. Call read_work first and pass its content_version as expected_content_version; if the work changed since, nothing is saved and you must read it again.',
  'Pass the new body as one of: content (markdown, or the full HTML of an artifact), markdown_path (a .md file, for a document or deck), or html_path (an .html file, for an artifact).',
  'Keep every standalone work://embed link and ```html fence already in the content: they are live renders.',
].join('\n')


export interface WorkToolResult {
  ok: boolean
  text: string
}

interface WorkToolArgs {
  cursor?: string
  work_id?: string
  query?: string
  type?: WorkType | 'any'
  limit?: number
  title?: string
  doc_type?: 'doc' | 'slides'
  content?: string
  html_path?: string
  markdown_path?: string
  expected_content_version?: number
}

export interface AgentWorkCreated {
  workId: string
  title: string
  foreignTaskId: string | null
  organizationId: string | null
}

export async function createAgentWork(
  title: string,
  docType: WorkType,
  content: string,
  ctx: WorkCreateCtx | undefined,
  linkToTask = true,
): Promise<AgentWorkCreated> {
  const foreignTaskId = foreignTaskIdFor(ctx?.sessionId)
  if (foreignTaskId) {
    const workId = randomUUID()
    const payload: WorkCreateOpPayload = {
      issueId: foreignTaskId,
      title,
      docType,
      content,
      agentProvider: ctx?.agentProvider ?? 'claude-code',
      originSessionId: ctx?.sessionId,
    }
    if (ctx?.cwd) payload.cwd = resolveHomePath(ctx.cwd)
    const op = await recordOutboxOp(actorFor(requireToolPrincipal()), { domain: 'works', resourceId: workId, name: 'create', payload, sessionId: ctx?.sessionId })
    applyWorkOpToForeignTask(ctx?.sessionId, op)
    return { workId, title, foreignTaskId, organizationId: null }
  }

  const { operations, context } = await workspaceToolContext(ctx?.sessionId)
  if (context.actingAgent) context.actingAgent.linkWorkToTask = linkToTask
  const input: WorkspaceCreateWork = {
    title, type: docType, content, originSessionId: context.actingAgent?.sessionId,
    agentProvider: ctx?.agentProvider,
  }
  if (ctx?.cwd) input.cwd = resolveHomePath(ctx.cwd)
  const created = await operations.createWork(context, input, randomUUID())

  return { workId: created.id, title: created.title, foreignTaskId: null, organizationId: organizationOf(context.home) }
}

function embedTokenNote(workId: string, title: string, type: WorkType): string {
  if (type !== 'artifact') return ''
  return ` — embed token: ${serializeWorkEmbed({ workId, title, type })}`
}

function htmlPathNotArtifact(title: string): WorkToolResult {
  return { ok: false, text: `html_path is for artifacts only. "${title}" is not an artifact; pass its content instead. Nothing was saved.` }
}

function markdownPathOnArtifact(title: string): WorkToolResult {
  return { ok: false, text: `markdown_path is for documents and decks. "${title}" is an artifact; pass html_path or its HTML as content. Nothing was saved.` }
}

async function workBody(tool: string, args: WorkToolArgs, context: WorkCreateCtx | undefined): Promise<{ content: string } | WorkToolResult> {
  const sources = [args.content, args.markdown_path, args.html_path].filter((source) => source !== undefined)
  if (sources.length > 1) return { ok: false, text: `${tool} takes one of content, markdown_path, or html_path.` }
  const input = args.markdown_path !== undefined ? 'markdown_path' : args.html_path !== undefined ? 'html_path' : null
  if (!input) return { content: args.content ?? '' }
  const read = await readWorkFile(input, args[input] ?? '', context)
  if ('error' in read) return { ok: false, text: `${tool} error: ${read.error}` }
  return { content: read.body }
}

function staleWrite(title: string, expectedContentVersion: number): WorkToolResult {
  return {
    ok: false,
    text: `Stale write: "${title}" changed after you read it at content_version ${expectedContentVersion}. Nothing was saved. Call read_work again, apply your change to the current content, and pass its content_version as expected_content_version.`,
  }
}

export async function executeWorkTool(
  name: string,
  args: WorkToolArgs,
  deps: WorkToolDeps = {},
): Promise<WorkToolResult> {
  try {
    if (name === 'list_works') {
      const query = args.query?.trim() ?? ''
      if (!query) {
        const { operations, context } = await workspaceToolContext(deps.ctx?.sessionId)
        const page = await operations.listWorks(context, { limit: 200, cursor: args.cursor })
        const works = page.items
        const foreignWorks = foreignLinkedItemsFor(deps.ctx?.sessionId).filter((item) => item.kind === 'work')
        if (works.length === 0 && foreignWorks.length === 0) {
          return { ok: true, text: 'No works are currently open.' }
        }
        const lines = [
          ...works.map(
            (w) => `- ${w.id} — "${w.title}" (${w.type}), updated ${w.updatedAt}${embedTokenNote(w.id, w.title, w.type)}`,
          ),
          ...foreignWorks.map(
            (w) => `- ${w.key} — "${w.title}" (${w.workType}, shipped from the task's host, read-only), updated ${w.updatedAt ?? 'unknown'}`,
          ),
        ]
        return { ok: true, text: `Open works:\n${lines.join('\n')}${page.nextCursor ? '\nNext cursor: ' + page.nextCursor : ''}` }
      }

      const rawType = args.type ?? 'any'
      const type = rawType === 'any' ? undefined : rawType
      const limit = args.limit === undefined ? 10 : Math.min(20, Math.max(1, Math.floor(args.limit)))

      const { operations, context } = await workspaceToolContext(deps.ctx?.sessionId)
      const hits = (await operations.searchWorks(context, { q: query, type, limit })).items
      if (!hits.length) return { ok: true, text: `No works match "${query}".` }
      const lines = hits.map(
        (hit) =>
          `- ${hit.id} — "${hit.title}" (${hit.type}), updated ${hit.updatedAt}${embedTokenNote(hit.id, hit.title, hit.type)}\n  ${hit.snippet}`,
      )
      const nextStep = '→ To read any result in full, call read_work with its id.'
      return { ok: true, text: `Works matching "${query}":\n${lines.join('\n')}\n\n${nextStep}` }
    }

    if (name === 'read_work') {
      const workId = String(args.work_id ?? '')
      if (!workId) return { ok: false, text: 'read_work requires a work_id.' }
      const { operations, context, remote } = await workspaceToolContext(deps.ctx?.sessionId)
      const loaded = await operations.getWork(context, workId).catch(error => {
        if (error instanceof SolusApiError && error.status === 404 && error.code !== 'moved') return null
        throw error
      })
      const work = loaded ? workRecord(loaded) : null
      if (!work) {
        const foreign = foreignLinkedItemFor(deps.ctx?.sessionId, 'work', workId)
        if (foreign) {
          return {
            ok: true,
            text: `Work "${foreign.title}" (${foreign.workType}, id: ${foreign.key}, content_version: ${foreign.contentVersion}) — a read-only copy shipped from the task's host; update_work cannot change it from here:\n\n${foreign.content}`,
          }
        }
        return { ok: false, text: `No work found with id "${workId}".` }
      }
      if (remote) return { ok: true, text: mentionsAsText(`Work "${work.title}" (${work.type}, id: ${work.id}, content_version: ${work.contentVersion})${embedTokenNote(work.id, work.title, work.type)}:\n\n${work.content}`) }
      const annotations = await loadWorkAnnotations(ANY_ORGANIZATION, workId)
      return {
        ok: true,
        text: mentionsAsText(`Work "${work.title}" (${work.type}, id: ${work.id}, content_version: ${work.contentVersion})${embedTokenNote(work.id, work.title, work.type)}:\n\n${work.content}${formatOpenThreads(annotations?.comments ?? [])}`),
      }
    }

    if (name === 'create_work') {
      const title = args.title?.trim() ? args.title : 'Untitled'
      const docType = args.doc_type === 'slides' ? 'slides' : 'doc'
      if (args.html_path !== undefined) return { ok: false, text: 'create_work makes documents and decks; call render_artifact for an HTML file.' }
      const body = await workBody('create_work', args, deps.ctx)
      if (!('content' in body)) return body
      const { content } = body
      if (!content.trim()) return { ok: false, text: 'create_work requires non-empty content or a markdown_path.' }

      const created = await createAgentWork(title, docType, content, deps.ctx)
      deps.onWorkCreated?.({ workId: created.workId, title: created.title, docType, content, organizationId: created.organizationId })
      const syncNote = created.foreignTaskId
        ? ` It belongs on the host of issue ${created.foreignTaskId}. ${WAITING_WRITE_NOTE}`
        : created.organizationId
          ? ' It is saved in the organization\'s Solus API.'
          : ''
      return { ok: true, text: `Created "${created.title}" (id: ${created.workId}).${syncNote}` }
    }

    if (name === 'update_work') {
      const workId = String(args.work_id ?? '')
      if (!workId) return { ok: false, text: 'update_work requires a work_id.' }
      const body = await workBody('update_work', args, deps.ctx)
      if (!('content' in body)) return body
      const { content } = body
      if (!content.trim()) return { ok: false, text: 'update_work requires non-empty content, a markdown_path, or an html_path.' }
      const title = args.title
      const expectedContentVersion = args.expected_content_version
      if (expectedContentVersion === undefined) return { ok: false, text: 'update_work requires expected_content_version: the content_version read_work returned.' }

      const { operations, context } = await workspaceToolContext(deps.ctx?.sessionId)
      const current = await operations.getWork(context, workId).catch(error => {
        if (error instanceof SolusApiError && error.status === 404 && error.code !== 'moved') return null
        throw error
      })
      const existing = current ? workRecord(current) : null
      if (!existing) {
        const foreign = foreignLinkedItemFor(deps.ctx?.sessionId, 'work', workId)
        const foreignTaskId = foreignTaskIdFor(deps.ctx?.sessionId)
        if (foreign && foreignTaskId) {
          if (args.html_path && foreign.workType !== 'artifact') return htmlPathNotArtifact(foreign.title)
          if (args.markdown_path && foreign.workType === 'artifact') return markdownPathOnArtifact(foreign.title)
          if (foreign.contentVersion !== expectedContentVersion) return staleWrite(foreign.title, expectedContentVersion)
          const payload: WorkUpdateOpPayload = {
            issueId: foreignTaskId,
            content,
            expectedContentVersion,
          }
          if (title !== undefined) payload.title = title
          const op = await recordOutboxOp(actorFor(requireToolPrincipal()), { domain: 'works', resourceId: workId, name: 'update', payload, sessionId: deps.ctx?.sessionId })
          applyWorkOpToForeignTask(deps.ctx?.sessionId, op)
          const foreignLayout = foreign.workType === 'artifact' ? await savedArtifactLayout(workId, foreign.contentVersion, content, deps) : undefined
          deps.onWorkUpdated?.({
            workId,
            title: title ?? foreign.title,
            docType: foreign.workType,
            content,
            updatedAt: new Date().toISOString(),
            contentVersion: foreign.contentVersion,
            organizationId: null,
            ...(foreignLayout && { layout: foreignLayout }),
          })
          return { ok: true, text: `Updated "${title ?? foreign.title}"${foreign.workType === 'artifact' ? ` (artifact, id: ${workId})` : ''}. New content_version: ${foreign.contentVersion}. The change belongs on the issue's host. ${WAITING_WRITE_NOTE}` }
        }
        return { ok: false, text: `No work found with id "${workId}".` }
      }

      if (args.html_path && existing.type !== 'artifact') return htmlPathNotArtifact(existing.title)
      if (args.markdown_path && existing.type === 'artifact') return markdownPathOnArtifact(existing.title)
      if (existing.contentVersion !== expectedContentVersion) return staleWrite(existing.title, expectedContentVersion)
      let saved
      try {
        saved = await operations.updateWork(context, workId, { content: restoreMentions(content, existing.content), title }, existing.updatedAt)
      } catch (error) {
        if (error instanceof SolusApiError && error.code === 'stale_version') return staleWrite(existing.title, expectedContentVersion)
        if (error instanceof SolusApiError && error.code === 'invalid_request') return { ok: false, text: error.message }
        throw error
      }

      const layout = saved.type === 'artifact' ? await savedArtifactLayout(saved.id, saved.contentVersion, saved.content, deps) : undefined
      deps.onWorkUpdated?.({
        workId: saved.id,
        title: saved.title,
        docType: saved.type,
        content: saved.content,
        updatedAt: saved.updatedAt,
        contentVersion: saved.contentVersion,
        organizationId: organizationOf(context.home),
        ...(layout && { layout }),
      })
      return { ok: true, text: `Updated "${saved.title}"${saved.type === 'artifact' ? ` (artifact, id: ${saved.id})` : ''}. New content_version: ${saved.contentVersion}.` }
    }

    return { ok: false, text: `Unknown work tool: ${name}` }
  } catch (err: any) {
    if (err instanceof SolusApiError && err.code === 'moved') {
      return { ok: false, text: `${err.message} Share moved it there, so this host no longer has it, and ${name} cannot read or change it from this session.` }
    }
    log.error('work_tool_failed', { tool: name, error: err instanceof Error ? err.message : String(err) })
    return { ok: false, text: `Work tool error: ${String(err?.message ?? err)}` }
  }
}

function workAgentTool(
  name: string,
  description: string,
  inputFields: AgentTool['inputFields'],
  requiresApproval: boolean,
  alwaysLoad = false,
): AgentTool {
  return {
    name,
    description,
    inputFields,
    requiresApproval,
    alwaysLoad,
    execute: async (args, context) => executeWorkTool(name, args, {
      ctx: {
        sessionId: context.sessionId(),
        agentProvider: context.provider,
        cwd: resolveHomePath(context.cwd),
      },
      onWorkCreated: (work) => context.emit({
        type: 'work_created',
        workId: work.workId,
        title: work.title,
        docType: work.docType,
        content: work.content,
        organizationId: work.organizationId,
      }),
      onWorkUpdated: (work) => context.emit({
        type: 'work_updated',
        toolId: context.parentToolUseId(),
        workId: work.workId,
        title: work.title,
        docType: work.docType,
        content: work.content,
        updatedAt: work.updatedAt,
        contentVersion: work.contentVersion,
        organizationId: work.organizationId,
        ...(work.layout && { layout: work.layout }),
      }),
    }),
  }
}

export const listWorksAgentTool = workAgentTool('list_works', LIST_DESC, listWorksFields, false)
export const readWorkAgentTool = workAgentTool('read_work', READ_DESC, readWorkFields, false)

export const createWorkAgentTool = workAgentTool('create_work', CREATE_DESC, createWorkFields, false, true)
export const updateWorkAgentTool = workAgentTool('update_work', UPDATE_DESC, updateWorkFields, true, true)
