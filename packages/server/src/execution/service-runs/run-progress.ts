import { sessionOutputKey, type SessionOutput } from '@solus/contracts/session-exchange'
import { RUN_EVENTS_MAX, RUN_EVENT_BYTES_MAX, RUN_RESULT_TEXT_MAX, type RunOutput } from '@solus/contracts/service-runs'
import { cutText } from '@solus/contracts/text-cut'
import type { NormalizedEvent } from '@solus/contracts/types'
import type { UnnumberedRunEvent } from '../../data/service-runs/service-run-store'
import { createLogger } from '../../logger'
import { outputFromEvent } from '../orchestration/session-outputs'

const log = createLogger('ServiceRuns', 'run-progress.ts')

const NAME_MAX = 200
const TITLE_MAX = 500
const URL_MAX = 2_048

const MESSAGE_ENDS: ReadonlySet<NormalizedEvent['type']> = new Set([
  'tool_call', 'permission_request', 'question_request', 'plan', 'context_compaction', 'user_message', 'task_complete',
])

type ProgressEvent = Extract<UnnumberedRunEvent, { type: 'run.message' | 'run.tool' | 'run.output' }>
type ProgressData = ProgressEvent extends infer Event ? Event extends ProgressEvent ? Omit<Event, 'at'> : never : never

export class RunProgress {
  lastMessage = ''
  outputNotValid = false
  private streamed = ''
  private lastStreamed: string | null = null
  private readonly openTools = new Map<string, string>()
  private readonly sentOutputs = new Set<string>()
  private events = 0
  private bytes = 0
  private isFull = false

  constructor(private readonly runId: string, private readonly sessionId: string, private readonly report: (event: ProgressEvent) => void) {}

  observe(event: NormalizedEvent): void {
    if ('parentToolUseId' in event && event.parentToolUseId) return
    if (event.type === 'text_chunk') {
      this.streamed += event.text
      return
    }
    if (event.type === 'assistant_message') return this.completeMessage(event.text)
    if (MESSAGE_ENDS.has(event.type)) this.endMessage()
    if (event.type === 'tool_call') this.startTool(event.toolId, event.toolName)
    else if (event.type === 'tool_result') this.endTool(event.toolUseId, event.isError === true)
    else if (event.type === 'tool_call_complete' && event.outcome) this.endTool(event.toolId, isFailedOutcome(event.outcome))
    else if (event.type === 'error' && event.kind === 'structured_output') this.outputNotValid = true
    else if (event.type === 'work_created' || event.type === 'artifact_created') {
      const output = outputFromEvent(event, this.sessionId)
      if (output) this.sendOutput(output)
    }
  }

  endMessage(): void {
    const text = this.streamed.trim()
    this.streamed = ''
    if (!text) return
    this.lastStreamed = text
    this.sendMessage(text)
  }

  sendOutput(output: SessionOutput): void {
    const key = sessionOutputKey(output)
    if (this.sentOutputs.has(key)) return
    this.sentOutputs.add(key)
    for (const entry of runOutputsOf(output)) this.send({ type: 'run.output', output: entry })
  }

  private completeMessage(message: string): void {
    const text = message.trim()
    this.streamed = ''
    const isSent = text === this.lastStreamed
    this.lastStreamed = null
    if (text && !isSent) this.sendMessage(text)
  }

  private sendMessage(text: string): void {
    this.lastMessage = cutText(text, RUN_RESULT_TEXT_MAX)
    this.send({ type: 'run.message', text: this.lastMessage })
  }

  private startTool(toolId: string, toolName: string): void {
    if (!toolId || !toolName || this.openTools.has(toolId)) return
    const name = cutText(toolName, NAME_MAX)
    this.openTools.set(toolId, name)
    this.send({ type: 'run.tool', tool: { id: cutText(toolId, NAME_MAX), name, state: 'started' } })
  }

  private endTool(toolId: string, isFailed: boolean): void {
    const name = this.openTools.get(toolId)
    if (!name) return
    this.openTools.delete(toolId)
    this.send({ type: 'run.tool', tool: { id: cutText(toolId, NAME_MAX), name, state: isFailed ? 'failed' : 'finished' } })
  }

  private send(data: ProgressData): void {
    if (this.isFull) return
    const event: ProgressEvent = { ...data, at: new Date().toISOString() }
    const bytes = Buffer.byteLength(JSON.stringify(event))
    if (this.events >= RUN_EVENTS_MAX || this.bytes + bytes > RUN_EVENT_BYTES_MAX) {
      this.isFull = true
      log.info('service_run_events_full', { runId: this.runId, sessionId: this.sessionId, events: this.events, bytes: this.bytes })
      return
    }
    this.events += 1
    this.bytes += bytes
    this.report(event)
  }
}

type ToolOutcome = NonNullable<Extract<NormalizedEvent, { type: 'tool_call_complete' }>['outcome']>

function isFailedOutcome({ status, exitCode, error, declined }: ToolOutcome): boolean {
  return !!error || !!declined || (exitCode ?? 0) !== 0 || status === 'failed' || status === 'declined'
}

export function runOutputsOf(output: SessionOutput): RunOutput[] {
  if (output.kind === 'pull_request') return [{ kind: 'pull_request', title: `Pull request #${output.number}`, url: output.url.length > URL_MAX ? null : output.url }]
  if (output.kind === 'changed_files') {
    const files = output.count === 1 ? '1 changed file' : `${output.count} changed files`
    return [{ kind: 'changed_files', title: cutText(output.branch ? `${files} on ${output.branch}` : files, TITLE_MAX), url: null }]
  }
  return output.kind === 'work' ? [{ kind: 'document', title: cutText(output.title, TITLE_MAX), url: null }] : []
}
