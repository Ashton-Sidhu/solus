import { createLogger } from '../logger'
import type { ReviewContext } from '@solus/contracts/review'
import type { AgentId, ReasoningEffort } from '@solus/contracts/types'
import type { ReviewProgressStep } from '@solus/contracts/review'
import type { AgentDispatcher } from '../execution/agents/agent-runner'
import type { TurnSeat } from '../execution/seats/seat-manager'
import { buildSystemPrompt } from '../execution/agents/system-hint'
import { instructionsFor } from '../execution/agents/run-input'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import { createReviewGuideAgentTool, type SubmittedGuide } from './review-guide-tool'
import { SPAN_SERVICES } from '../data/insights/registries'

const log = createLogger('review', 'review-agent.ts')
const REVIEW_AGENT_TIMEOUT_MS = 10 * 60_000

export interface ReviewAgentInput {
  organizationId: string
  workTree: string
  base: string
  head?: string | null
  context: ReviewContext
  agent: AgentId
  model?: string | null
  seat?: TurnSeat
  reasoningEffort?: ReasoningEffort | null
  reviewGuideInstructions?: string
  executionPreferences?: ExecutionPreferences
  requestInstructions?: string
  inlineDiff?: string | null
  onProgress?: (step: ReviewProgressStep) => void
  abortSignal?: AbortSignal
}

export async function runReviewAgent(
  dispatcher: AgentDispatcher,
  input: ReviewAgentInput,
): Promise<SubmittedGuide | null> {
  const prompt = buildPrompt(input)
  const reasoningEffort = input.reasoningEffort ?? 'high'

  let captured: SubmittedGuide | null = null
  const submitGuideTool = createReviewGuideAgentTool((guide) => {
    input.onProgress?.('writing')
    captured = guide
  })
  try {
    const run = dispatcher.runAgent({
      organizationId: input.organizationId,
      provider: input.agent,
      prompt,
      cwd: input.workTree,
      tools: [submitGuideTool],
      model: input.model,
      seat: input.seat,
      reasoningEffort,
      permissionMode: 'plan',
      persistence: 'ephemeral',
      service: SPAN_SERVICES.reviewGuide,
      unattended: true,
      timeoutMs: REVIEW_AGENT_TIMEOUT_MS,
      systemPrompt: buildSystemPrompt(instructionsFor(input.executionPreferences, input.model)) || undefined,
    })
    const cancel = () => run.cancel()
    if (input.abortSignal?.aborted) cancel()
    else input.abortSignal?.addEventListener('abort', cancel, { once: true })
    try {
      await run.done
    } finally {
      input.abortSignal?.removeEventListener('abort', cancel)
    }
  } catch (err) {
    log.error('review_agent_run_failed', { agent: input.agent, error: String(err) })
  }

  if (!captured) {
    log.warn('review_agent_no_usable_guide', { agent: input.agent })
    return null
  }
  return captured
}


function buildPrompt(input: ReviewAgentInput): string {
  const parts: string[] = []
  const diffRange = input.head ? `${input.base} ${input.head}` : input.base

  parts.push(
    'Use the solus-review skill in author mode.',
    '',
    'Mode: author.',
    `Resolved base: ${input.base}`,
    ...(input.head ? [`Resolved head: ${input.head}`] : []),
    `Resolved working tree: ${input.workTree}`,
    'The review scope is already decided. Do not ask the user to choose a commit, path, or narrower scope.',
    'This is an unattended background run.',
    '',
  )

  if (input.inlineDiff) {
    parts.push(
      'The COMPLETE diff for this change is provided at the end of this message — do NOT gather it',
      'with git; review it directly. It already includes new/untracked files (as additions with full',
      `content) and everything in the resolved ${input.head ? 'pull request' : 'working tree'} range. If a hunk needs`,
      'surrounding context, use Read/Grep on the working tree; otherwise you need no git commands.',
      '',
    )
  } else {
    parts.push(
      `Gather exactly this scope with \`git diff ${diffRange} --stat\` and \`git diff ${diffRange}\`.`,
      'Scope individual reads with `-- <path>` when useful, but account for every changed file.',
      ...(input.head
        ? []
        : ['List untracked files with `git ls-files --others --exclude-standard` and read each one in full.']),
      '',
    )
  }

  if (input.reviewGuideInstructions?.trim()) {
    parts.push(
      'Review guide instructions from Settings:',
      input.reviewGuideInstructions.trim(),
      '',
    )
  }

  if (input.requestInstructions?.trim()) {
    parts.push(
      'Review instructions supplied with this request:',
      input.requestInstructions.trim(),
      '',
    )
  }

  parts.push(
    'When you are done, call `submit_review_guide` exactly once with the complete guide.',
    'The tool arguments are the deliverable; do not also write the guide as prose.',
    '',
  )

  if (input.inlineDiff) {
    parts.push(
      `Diff (\`git diff ${diffRange}\`):`,
      '```diff',
      input.inlineDiff,
      '```',
      '',
    )
  }

  return parts.join('\n')
}
