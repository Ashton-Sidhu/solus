import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { BaseAgentBackend } from '@solus/server/execution/agents/base-backend'
import { solusDir } from '@solus/server/platform/paths'
import { createWork } from '@solus/server/data/works/works'
import { Work } from '@solus/server/data/works/work'
import { executeAgentTool } from '@solus/server/execution/agents/tools/agent-tool'
import { workPreview } from '@solus/contracts/work-preview'
import type { AgentBackend, PermissionResponder, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { AgentRunSessionState } from '@solus/server/execution/agents/agent-runner'
import type {
  AgentId,
  AgentMetadata,
  NormalizedEvent,
  PlanDescriptor,
  PluginCommandsResult,
  UsageData,
} from '@solus/contracts/types'
import type { ProviderHistoryPage, SessionLoadMessage } from '@solus/contracts/session-history'
import type { AgentRunRequest } from '@solus/server/execution/agents/agent-runner'
import type { ThreadFile } from '@solus/server/sync/sessions/session-archive-writer'
import { importThreadFiles, type ThreadImportRequest, type ThreadImportResult } from '@solus/server/execution/agents/thread-import'
import { beginTurnCheckpoint, endTurnCheckpoint, type CheckpointTarget } from '@solus/server/git/turn-checkpoints'

const MOCK_SESSION_ID = 'mock-session-001'
const MOCK_PLAN_TOOL_USE_ID = 'mock-plan-tool-001'

/** The flat input a `__MOCK_TOOL__` prompt gives one host tool. */
type MockToolInput = Record<string, string | number | boolean>
const mockToolCallSchema = z.object({
  name: z.string().min(1),
  input: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
})

/** The tool call a `__MOCK_TOOL__ {json}` prompt names, or null. */
function mockToolCall(prompt: string): { name: string; input: MockToolInput } | null {
  const at = prompt.indexOf('__MOCK_TOOL__')
  if (at === -1) return null
  return mockToolCallSchema.parse(JSON.parse(prompt.slice(at + '__MOCK_TOOL__'.length).trim()))
}
/**
 * Every run this backend is handed, one JSON line each, under the host's data
 * directory. The Lab runs the host in another process, so this file is how a
 * scenario proves what the provider would have been spawned with: the prompt, the
 * seat (Step 2 plan §5), and the names of the tools the run was handed (an MCP
 * server's tools join a run for its person only). Nothing else is recorded.
 */
const MOCK_RUNS_FILE = join(solusDir(), 'lab', 'mock-runs.ndjson')

export interface MockRunRecord {
  at: number
  prompt: string
  seat: AgentRunRequest['seat'] | null
  /** What the provider CLI would have read: the seat's `.credentials.json`, or the env token; null for the host login. */
  credential: string | null
  /** The names of the tools the run was handed. */
  tools: string[]
  conversation: AgentRunRequest['conversation']
}

/** The Lab's cloud proofs (docs/plans/cloud-service-model.md §5): the credential material a run saw. */
function credentialSeenBy(request: AgentRunRequest): string | null {
  const seat = request.seat
  if (!seat || seat.seat.kind === 'host-login') return null
  if (seat.envToken) return `token:${seat.envToken}`
  const file = join(seat.home, '.credentials.json')
  try {
    return existsSync(file) ? readFileSync(file, 'utf8').slice(0, 4_000) : null
  } catch {
    return null
  }
}

function recordRun(request: AgentRunRequest): void {
  const record: MockRunRecord = { at: Date.now(), prompt: request.prompt, seat: request.seat ?? null, credential: credentialSeenBy(request), tools: request.tools.map((tool) => tool.name), conversation: request.conversation }
  try {
    mkdirSync(join(solusDir(), 'lab'), { recursive: true })
    appendFileSync(MOCK_RUNS_FILE, `${JSON.stringify(record)}\n`)
  } catch {
    // A host with no writable data directory still runs; only the Lab reads this.
  }
}
/**
 * A transcript on disk for the cloud proofs (§4, §6): a real provider keeps its
 * history in a file the host reads back, and a runner mirrors that file to the
 * workspace service. The mock keeps one only for sessions whose first prompt
 * carried `__MOCK_CLOUD__`, so every other test still opens on an empty page
 * and sees the live stream alone.
 */
function transcriptFile(sessionId: string): string {
  return join(solusDir(), 'lab', 'transcripts', `${sessionId}.json`)
}

function threadFile(threadId: string): string {
  return join(solusDir(), 'lab', 'threads', `${threadId}.jsonl`)
}

function readTranscript(sessionId: string): SessionLoadMessage[] {
  const file = transcriptFile(sessionId)
  if (!existsSync(file)) return []
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as SessionLoadMessage[]
  } catch {
    return []
  }
}

function appendTranscript(sessionId: string, message: SessionLoadMessage): void {
  mkdirSync(join(solusDir(), 'lab', 'transcripts'), { recursive: true })
  const rows = readTranscript(sessionId)
  rows.push(message)
  writeFileSync(transcriptFile(sessionId), JSON.stringify(rows))
}

/**
 * `__MOCK_REFRESH__`: the provider CLI swapped its refresh token during the turn
 * and wrote the new credential set (§5). Bumps a counter in the seat's file so a
 * runner's write-back is observable.
 */
function refreshCredentialFile(request: AgentRunRequest): void {
  const seat = request.seat
  if (!seat || seat.seat.kind === 'host-login') return
  const file = join(seat.home, '.credentials.json')
  if (!existsSync(file)) return
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { claudeAiOauth?: { accessToken?: string; refreshCount?: number } }
    const oauth = parsed.claudeAiOauth ?? {}
    const count = (oauth.refreshCount ?? 0) + 1
    parsed.claudeAiOauth = { ...oauth, accessToken: `refreshed-${count}`, refreshCount: count, expiresAt: Date.now() + 60 * 60_000 }
    writeFileSync(file, JSON.stringify(parsed), { mode: 0o600 })
  } catch {
    // A file the mock cannot read is not the proof's concern.
  }
}

const MOCK_PLAN_CONTENT = `# Implementation Plan

## Overview
This is a mock plan for testing purposes.

## Steps
1. Set up the project structure
2. Implement the core feature
3. Write tests
4. Deploy

## Notes
- This plan was generated by the test mock backend
- All steps should be completed in order
`

const MOCK_METADATA: AgentMetadata = {
  id: 'claude-code',
  label: 'Claude Code (Mock)',
  models: [{ id: 'mock-model', label: 'Mock Model' }],
  defaultModel: 'mock-model',
}

export class MockAgentBackend extends BaseAgentBackend implements AgentBackend {
  readonly id: AgentId = 'claude-code'
  readonly metadata: AgentMetadata = MOCK_METADATA
  readonly permissions: PermissionResponder
  /** The checkpoint target of each session run, until its end checkpoint. */
  private readonly checkpoints = new WeakMap<RunHandle, CheckpointTarget>()

  private permissionSeq = 0
  private pendingPermissions = new Map<string, { handle: RunHandle; sessionId: string | null; workUpdate?: { workId: string; title: string; docType: 'doc' | 'slides'; content: string } }>()

  /** Override per-test via mockResponses map: prompt substring → response text */
  static responses = new Map<string, string>([
    // NOTE: trigger keyword avoids markdown-special chars (e.g. `_`) because the
    // chat input is a markdown editor that escapes them on serialize, which would
    // stop the typed prompt from matching this key.
    ['MOCKMARKDOWN', '**Bold text** and _italic_ text.\n\n## Heading\n\nA paragraph with `code` inside.'],
    ['', 'This is a mock response from the test agent.'],
  ])

  constructor() {
    super()
    this.permissions = {
      getPendingInfo: (questionId) => {
        const pending = this.pendingPermissions.get(questionId)
        return pending ? { toolName: 'Bash', sessionId: pending.sessionId } : undefined
      },
      respondToPermission: (questionId, decision) => this._respondToPermission(questionId, decision),
      respondToQuestion: () => false,
      clearPendingForSession: (sessionId) => {
        for (const [questionId, pending] of this.pendingPermissions) {
          if (pending.sessionId === sessionId) this.pendingPermissions.delete(questionId)
        }
      },
      setCurrentSessionId: () => {},
    }
  }

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    recordRun(request)
    let _resolveRun!: () => void
    let _rejectRun!: (err: Error) => void
    const runPromise = new Promise<void>((res, rej) => { _resolveRun = res; _rejectRun = rej })

    const handle: RunHandle & { request?: AgentRunRequest } = {
      request,
      agentSessionId: null,
      // The Solus session id, as the real adapters keep it: a tool reads it to find its session's home.
      sessionId: sessionState?.sessionId,
      persistence: request.persistence,
      startedAt: Date.now(),
      toolCallCount: 0,
      sawPermissionRequest: false,
      permissionDenials: [],
      abortController: new AbortController(),
      runPromise,
      _resolveRun,
      _rejectRun,
    }
    this.pendingRuns.push(handle)

    // A session turn is checkpointed at each end, as the Claude and Codex
    // adapters do (`claude-backend.ts`): the session repository and a
    // continuation read the code from these checkpoints.
    const checkpoint: CheckpointTarget | null = request.persistence === 'session' && sessionState
      ? { sessionId: sessionState.sessionId, workTree: request.cwd }
      : null
    if (checkpoint) this.checkpoints.set(handle, checkpoint)

    // Emit events asynchronously so the caller can register listeners first.
    setImmediate(() => {
      void (checkpoint ? beginTurnCheckpoint(checkpoint) : Promise.resolve())
        .catch(() => {})
        .then(() => this._emitConversation(handle, request))
    })

    return handle
  }

  private _emitConversation(handle: RunHandle, request: AgentRunRequest) {
    if (handle.abortController.signal.aborted) return

    // The chat input is a markdown editor that backslash-escapes underscores on
    // serialize (e.g. `__MOCK_DOCUMENT__` → `\__MOCK_DOCUMENT_\_`). Strip the
    // escapes so the literal trigger strings below (and in specs) still match.
    const prompt = request.prompt.replace(/\\/g, '')
    const responseText = this._responseFor(prompt)
    if (prompt.includes('__MOCK_WRITE_FILE__')) writeFileSync(join(request.cwd, 'note.txt'), `${prompt}\n`)

    const threadId = request.conversation?.kind === 'resume' ? request.conversation.threadId
      : request.conversation?.kind === 'fork' ? `mock-fork-${createHash('sha256').update(request.prompt).digest('hex').slice(0, 12)}` : MOCK_SESSION_ID

    this.promoteToActive(handle, threadId)

    this.emit('normalized', MOCK_SESSION_ID, {
      type: 'session_init',
      sessionId: threadId,
      model: 'mock-model',
      skills: [],
    } satisfies NormalizedEvent)

    mkdirSync(join(solusDir(), 'lab', 'threads'), { recursive: true })
    appendFileSync(threadFile(threadId), `${JSON.stringify({ prompt, response: responseText })}\n`)

    // A cloud session keeps a transcript on disk from its first prompt on.
    const keepsTranscript = prompt.includes('__MOCK_CLOUD__') || existsSync(transcriptFile(MOCK_SESSION_ID))
    if (keepsTranscript) appendTranscript(MOCK_SESSION_ID, { role: 'user', content: prompt, timestamp: Date.now() })

    // `__MOCK_TOOL__ {"name": "<tool>", "input": {...}}`: run that one host tool
    // with that input, as a provider adapter would, and answer with its result.
    // First: the input may itself carry another trigger, such as a child's prompt.
    const toolCall = mockToolCall(prompt)
    if (toolCall) {
      void this._runToolCalls(handle, request, [[toolCall.name, toolCall.input]])
      return
    }

    // A turn long enough to be killed in the middle: one assistant row per chunk
    // lands in the transcript as it streams, as a provider's file would grow.
    if (prompt.includes('__MOCK_SLOW__')) {
      void this._streamSlowly(handle, request, keepsTranscript)
      return
    }

    // Run the real create_work tool the host handed this run,
    // exactly as a provider adapter would (the Lab's cloud-workspace proof:
    // where an agent's writes land depends on the host, not on the backend).
    if (prompt.includes('__MOCK_AGENT_TOOLS__')) {
      void this._runAgentTools(handle, request)
      return
    }

    // Emit a plan event for plan-triggering prompts.
    if (prompt.includes('__MOCK_PLAN__')) {
      this.emit('normalized', MOCK_SESSION_ID, {
        type: 'plan',
        planContent: MOCK_PLAN_CONTENT,
        planFilePath: '',
        questionId: '',
        options: [],
        planToolUseId: MOCK_PLAN_TOOL_USE_ID,
      } satisfies NormalizedEvent)
    }

    // Drive a create_work tool call (skeleton card → persist → work_created)
    // for document-triggering prompts. Fixed id so __MOCK_WORK_UPDATE__ targets it.
    // The _SLOW_ variant paces chunks so the generating-skeleton phase is observable.
    if (prompt.includes('__MOCK_DOCUMENT__') || prompt.includes('__MOCK_DOCUMENT_SLOW__')) {
      void this._streamCreateWork(handle, {
        workId: 'mock-work-001',
        title: 'Mock Test Document',
        docType: 'doc',
        content: [
          '# Mock Test Document',
          '',
          'This is a test document created by the mock agent.',
          '',
          '```typescript',
          'const ready = true',
          '```',
          '',
          '| State | Owner |',
          '| --- | --- |',
          '| Ready | Solus |',
        ].join('\n'),
        completion: 'Created the document.',
        slow: prompt.includes('__MOCK_DOCUMENT_SLOW__'),
      })
      return
    }

    // Drive a render_artifact call (skeleton → artifact_created). The HTML carries
    // an <input> so the expand-without-reload test can prove state survives.
    if (prompt.includes('__MOCK_ARTIFACT_HTML__')) {
      void this._emitArtifact(handle, {
        kind: 'html',
        html: '<!doctype html><html><body style="margin:0;padding:24px;font-family:sans-serif">'
          + '<h2>Interactive artifact</h2><input id="v" data-testid="artifact-input" value="0" />'
          + '</body></html>',
        completion: 'Rendered the interactive artifact.',
      })
      return
    }

    if (prompt.includes('__MOCK_ARTIFACT_IMAGE__')) {
      // A 1x1 transparent PNG written to a temp file so the host's signed asset
      // URL has a real file to stream.
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg==',
        'base64',
      )
      const filePath = join(tmpdir(), 'mock-artifact.png')
      writeFileSync(filePath, pngBytes)
      void this._emitArtifact(handle, {
        kind: 'image',
        path: filePath,
        completion: 'Rendered the image.',
      })
      return
    }

    // Emit a work_updated event (agent revised an existing work in place).
    // Persist as an agent write so a "previous version" snapshot exists for the
    // revision-diff ("View changes"), mirroring the real update_work path.
    if (prompt.includes('__MOCK_WORK_UPDATE__')) {
      const content = '# Mock Test Document (updated)\n\nThe agent revised this document in place.'
      void Work.byId('local', 'mock-work-001')
        .then((work) => work.updateContent({ content, expectedContentVersion: work.contentVersion, author: { kind: 'agent', sessionId: MOCK_SESSION_ID }, reason: 'agent' }))
        .catch(() => {})
        .then(() => {
          this.emit('normalized', MOCK_SESSION_ID, {
            type: 'work_updated',
            workId: 'mock-work-001',
            title: 'Mock Test Document',
            docType: 'doc',
            content,
            updatedAt: new Date().toISOString(),
          } satisfies NormalizedEvent)
          this._completeRun(handle, 'Updated the document.')
        })
      return
    }

    // Emit an update_work permission request; on approve, emit work_updated.
    if (prompt.includes('__MOCK_WORK_TOOL_PERMISSION__')) {
      const questionId = `mock-permission-q-${++this.permissionSeq}`
      this.pendingPermissions.set(questionId, {
        handle,
        sessionId: MOCK_SESSION_ID,
        workUpdate: {
          workId: 'mock-work-001',
          title: 'Mock Test Document',
          docType: 'doc',
          content: '# Mock Test Document (agent-updated)\n\nApproved via permission prompt.',
        },
      })
      this.emit('normalized', MOCK_SESSION_ID, {
        type: 'permission_request',
        questionId,
        toolName: 'mcp__solus-works__update_work',
        toolDescription: 'Update a work the user has open',
        toolInput: { work_id: 'mock-work-001' },
        options: [
          { id: 'allow', kind: 'allow', label: 'Allow' },
          { id: 'deny', kind: 'deny', label: 'Deny' },
        ],
      } satisfies NormalizedEvent)
      return
    }

    // Emit a rate limit event for rate-limit-triggering prompts.
    if (prompt.includes('__MOCK_RATE_LIMIT__')) {
      this.emit('normalized', MOCK_SESSION_ID, {
        type: 'rate_limit',
        status: 'paused',
        resetsAt: Math.floor(Date.now() / 1000) + 300,
        rateLimitType: 'output_tokens',
        isUsingOverage: false,
      } satisfies NormalizedEvent)
      // Don't emit exit — the session stays rate_limited until the user acts.
      this.activeRuns.delete(MOCK_SESSION_ID)
      return
    }

    // Emit a permission request for permission-triggering prompts.
    if (prompt.includes('__MOCK_PERMISSION__')) {
      const questionId = `mock-permission-q-${++this.permissionSeq}`
      this.pendingPermissions.set(questionId, { handle, sessionId: MOCK_SESSION_ID })
      this.emit('normalized', MOCK_SESSION_ID, {
        type: 'permission_request',
        questionId,
        toolName: 'Bash',
        toolDescription: 'Run a shell command',
        toolInput: { command: 'echo test' },
        options: [
          { id: 'allow', kind: 'allow', label: 'Allow' },
          { id: 'deny', kind: 'deny', label: 'Deny' },
        ],
      } satisfies NormalizedEvent)
      // Pause here — control-plane will set status to awaiting_input.
      return
    }

    // Report token usage for the context meter. Real providers report window
    // occupancy and run spend as separate figures; so does this.
    if (prompt.includes('__MOCK_USAGE__')) {
      this.emit('normalized', MOCK_SESSION_ID, {
        type: 'usage',
        context: {
          usedTokens: 60_000,
          windowTokens: 200_000,
          inputTokens: 50_000,
          cacheReadTokens: 10_000,
        },
      } satisfies NormalizedEvent)
      this._completeRun(handle, responseText, [], {
        inputTokens: 50_000,
        outputTokens: 1_200,
        cacheReadTokens: 10_000,
        cacheCreationTokens: 0,
      })
      return
    }

    this._completeRun(handle, responseText)
  }

  /** `__MOCK_AGENT_TOOLS__`: one `create_work` through the host's own tool
   *  executor, with the context a provider adapter builds. The completion text
   *  carries the result, so a reader can see the id. There is no `create_task`
   *  call: that tool creates a real task on GitHub or Jira, which a mock run
   *  must never do. */
  private async _runAgentTools(handle: RunHandle, request: AgentRunRequest): Promise<void> {
    await this._runToolCalls(handle, request, [
      ['create_work', { title: 'Runner work from the mock agent', doc_type: 'doc', content: '# Runner work\n\nWritten by __MOCK_AGENT_TOOLS__.' }],
    ])
  }

  /** Runs host tools in order with the context a provider adapter builds, then
   *  completes the turn with each result. */
  private async _runToolCalls(handle: RunHandle, request: AgentRunRequest, calls: Array<[string, MockToolInput]>): Promise<void> {
    // The run's own thread: a resumed thread is not the mock's first one, and an event under another id reaches no session.
    const thread = handle.agentSessionId ?? MOCK_SESSION_ID
    const context = {
      provider: this.id,
      cwd: request.cwd,
      // The Solus session id, as the real adapters pass it.
      sessionId: () => handle.sessionId,
      abortSignal: handle.abortController.signal,
      parentToolUseId: () => undefined,
      emit: (event: NormalizedEvent) => this.emit('normalized', thread, event),
    }
    const results: string[] = []
    for (const [index, [name, input]] of calls.entries()) {
      if (handle.abortController.signal.aborted) return
      const agentTool = request.tools.find((candidate) => candidate.name === name)
      const toolId = `mock-agent-tool-${index}`
      this.emit('normalized', thread, { type: 'tool_call', toolName: `mcp__solus__${name}`, toolId, index } satisfies NormalizedEvent)
      const result = agentTool
        ? await executeAgentTool(agentTool, input, context)
        : { ok: false, text: `The host handed this run no ${name} tool.` }
      this.emit('normalized', thread, { type: 'tool_call_complete', index, toolId, toolInput: JSON.stringify(input) } satisfies NormalizedEvent)
      results.push(`${name}: ${result.ok ? 'ok' : 'failed'} — ${result.text}`)
    }
    this._completeRun(handle, results.join('\n'))
  }

  /** Drive the full create_work path: a tool call whose input arrives in chunks
   *  (pacing the generating-skeleton phase), then persistence, then work_created
   *  to finalize. Mirrors the real Claude/Codex create flow. */
  private async _streamCreateWork(
    handle: RunHandle,
    opts: { workId: string; title: string; docType: 'doc' | 'slides'; content: string; completion: string; slow?: boolean },
  ): Promise<void> {
    if (handle.abortController.signal.aborted) return
    const pace = () => (opts.slow ? new Promise((r) => setTimeout(r, 100)) : Promise.resolve())

    const toolId = `mock-create-${opts.workId}`
    this.emit('normalized', MOCK_SESSION_ID, {
      type: 'tool_call',
      toolName: 'mcp__solus-works__create_work',
      toolId,
      index: 0,
    } satisfies NormalizedEvent)

    // Pace the running phase in a few steps so _SLOW_ keeps the skeleton up; the
    // full tool input now lands on completion, mirroring the real Claude/Codex flow.
    const inputJson = JSON.stringify({ title: opts.title, doc_type: opts.docType, content: opts.content })
    for (let i = 0; i < 4; i++) {
      if (handle.abortController.signal.aborted) return
      await pace()
    }
    this.emit('normalized', MOCK_SESSION_ID, { type: 'tool_call_complete', index: 0, toolId, toolInput: inputJson } satisfies NormalizedEvent)
    await pace()

    // Persist under the fixed id so later update_work calls target the same work.
    await createWork(opts.title, opts.docType, opts.content, workPreview(opts.docType, opts.content), MOCK_SESSION_ID, 'claude-code', '~', opts.workId).catch(() => {})

    this.emit('normalized', MOCK_SESSION_ID, {
      type: 'work_created',
      workId: opts.workId,
      title: opts.title,
      docType: opts.docType,
      content: opts.content,
    } satisfies NormalizedEvent)

    this._completeRun(handle, opts.completion)
  }

  /** Drive the render_artifact path: a tool call (provisional skeleton), then
   *  artifact_created to finalize, mirroring the real Claude/Codex flow. */
  private async _emitArtifact(
    handle: RunHandle,
    opts: { kind: 'html' | 'image'; html?: string; path?: string; completion: string },
  ): Promise<void> {
    if (handle.abortController.signal.aborted) return

    this.emit('normalized', MOCK_SESSION_ID, {
      type: 'tool_call',
      toolName: 'mcp__solus__render_artifact',
      toolId: 'mock-artifact-call',
      index: 0,
    } satisfies NormalizedEvent)

    this.emit('normalized', MOCK_SESSION_ID, {
      type: 'artifact_created',
      kind: opts.kind,
      html: opts.html,
      path: opts.path,
    } satisfies NormalizedEvent)

    this._completeRun(handle, opts.completion)
  }

  private _respondToPermission(questionId: string, decision: string): boolean {
    const pending = this.pendingPermissions.get(questionId)
    if (!pending) return false

    this.pendingPermissions.delete(questionId)
    const sessionId = pending.sessionId ?? MOCK_SESSION_ID
    const denied = decision === 'deny'

    this.emit('normalized', sessionId, {
      type: 'permission_resolved',
      questionId,
    } satisfies NormalizedEvent)

    if (!denied && pending.workUpdate) {
      this.emit('normalized', sessionId, {
        type: 'work_updated',
        workId: pending.workUpdate.workId,
        title: pending.workUpdate.title,
        docType: pending.workUpdate.docType,
        content: pending.workUpdate.content,
        updatedAt: new Date().toISOString(),
      } satisfies NormalizedEvent)
    }

    this._completeRun(
      pending.handle,
      denied
        ? 'Permission denied. The mock test agent completed without running the command.'
        : 'Permission approved. The mock test agent completed after running the command.',
      denied ? [{ toolName: 'Bash', toolUseId: questionId }] : [],
    )

    return true
  }

  private _completeRun(
    handle: RunHandle & { request?: AgentRunRequest },
    responseText: string,
    permissionDenials: Array<{ toolName: string; toolUseId: string }> = [],
    usage: UsageData = {},
  ) {
    if (handle.abortController.signal.aborted) return
    const checkpoint = this.checkpoints.get(handle)
    this.checkpoints.delete(handle)
    if (!checkpoint) {
      this._emitCompletion(handle, responseText, permissionDenials, usage)
      return
    }
    // The turn's end checkpoint comes before its result, as the real adapters' `onTurnComplete`.
    void endTurnCheckpoint(checkpoint, { userMessagePreview: handle.request?.prompt.slice(0, 200) })
      .catch(() => null)
      .then(() => this._emitCompletion(handle, responseText, permissionDenials, usage))
  }

  private _emitCompletion(
    handle: RunHandle & { request?: AgentRunRequest },
    responseText: string,
    permissionDenials: Array<{ toolName: string; toolUseId: string }>,
    usage: UsageData,
  ) {
    if (handle.abortController.signal.aborted) return

    const sessionId = handle.agentSessionId ?? MOCK_SESSION_ID

    // Stream the response in word-sized chunks to exercise the text_chunk path.
    const words = responseText.split(' ')
    for (let i = 0; i < words.length; i++) {
      if (handle.abortController.signal.aborted) break
      this.emit('normalized', sessionId, {
        type: 'text_chunk',
        text: (i === 0 ? '' : ' ') + words[i],
      } satisfies NormalizedEvent)
    }

    this.emit('normalized', sessionId, {
      type: 'task_complete',
      result: responseText,
      costUsd: 0,
      durationMs: 10,
      numTurns: 1,
      usage,
      sessionId,
      permissionDenials,
    } satisfies NormalizedEvent)

    if (existsSync(transcriptFile(sessionId))) appendTranscript(sessionId, { role: 'assistant', content: responseText, timestamp: Date.now() })
    if (handle.request?.prompt.includes('__MOCK_REFRESH__')) refreshCredentialFile(handle.request)

    handle._resolveRun()
    this.emit('exit', sessionId, 0, null)
    this.activeRuns.delete(sessionId)
    this.finishedRuns.set(sessionId, handle)
    setTimeout(() => this.finishedRuns.delete(sessionId), 5000)
  }

  /** `__MOCK_SLOW__`: eight chunks, four hundred milliseconds apart, each a transcript row of its own. */
  private async _streamSlowly(handle: RunHandle, request: AgentRunRequest, keepsTranscript: boolean): Promise<void> {
    for (let index = 1; index <= 8; index++) {
      await new Promise((r) => setTimeout(r, 400))
      if (handle.abortController.signal.aborted) return
      const text = `slow chunk ${index} of 8`
      this.emit('normalized', MOCK_SESSION_ID, { type: 'text_chunk', text: `${index === 1 ? '' : ' '}${text}` } satisfies NormalizedEvent)
      if (keepsTranscript) appendTranscript(MOCK_SESSION_ID, { role: 'assistant', content: text, timestamp: Date.now() })
    }
    this._completeRun(handle, 'slow run done')
  }

  private _responseFor(prompt: string): string {
    for (const [key, value] of MockAgentBackend.responses) {
      if (key === '' || prompt.toLowerCase().includes(key.toLowerCase())) {
        return value
      }
    }
    return 'Mock response.'
  }

  protected override _errorMessage(_exitCode: number | null): string {
    return 'Mock error'
  }

  /**
   * Input into the running turn. A real provider takes it while it works; the
   * mock takes only a prompt that asks for it (`__MOCK_STEER__`) and answers null
   * to any other, the answer of a turn that just ended. A steered prompt is
   * recorded like a run's, so the Lab reads what the provider received.
   */
  async steerSession(threadId: string, options: { prompt: string }): Promise<RunHandle | null> {
    const handle: (RunHandle & { request?: AgentRunRequest }) | undefined = this.activeRuns.get(threadId)
    if (!handle?.request || !options.prompt.includes('__MOCK_STEER__')) return null
    recordRun({ ...handle.request, prompt: options.prompt })
    return handle
  }

  async loadSession(sessionId: string, _projectPath?: string, limit?: number): Promise<SessionLoadMessage[]> {
    const rows = readTranscript(sessionId)
    return limit === undefined ? rows : rows.slice(-limit)
  }

  async threadFiles(threadId: string): Promise<ThreadFile[]> {
    const path = threadFile(threadId)
    return existsSync(path) ? [{ key: 'thread', relativePath: `${threadId}.jsonl`, path }] : []
  }

  async importThread(request: ThreadImportRequest): Promise<ThreadImportResult> {
    return importThreadFiles(join(solusDir(), 'lab', 'threads'), request.files, request.signal, request.replaceConflicts)
  }

  // The mock keeps no transcript on disk unless a prompt asked for one, so a
  // session opens on an empty page and the live turn is what a client sees.
  // Without this the control plane refuses the read outright, and a client
  // cannot tell that from a failed one — a resumed session would show an error
  // instead of the stream.
  async loadSessionPage(sessionId: string, _projectPath: string | undefined, limit: number, before?: string): Promise<ProviderHistoryPage> {
    const rows = readTranscript(sessionId)
    const end = before === undefined ? rows.length : Math.max(0, Math.min(rows.length, Number(before)))
    const start = Math.max(0, end - limit)
    return { messages: rows.slice(start, end), before: start > 0 ? String(start) : null }
  }

  async listPlans(_projectPath: string | undefined, _allProjects: boolean): Promise<PlanDescriptor[]> {
    return []
  }

  async loadPlanContent(_sessionId: string, _projectPath: string, _planToolUseId: string): Promise<string | null> {
    return null
  }

  async listPluginCommands(_workingDirectory: string): Promise<PluginCommandsResult> {
    return { global: [], project: [] }
  }

  async refreshPluginCommands(): Promise<void> {}
}
