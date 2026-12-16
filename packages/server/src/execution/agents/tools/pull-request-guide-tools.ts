import { z } from 'zod'
import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import type { ReviewGuide, ReviewGuideStatusEvent } from '@solus/contracts/review'
import type { IpcContext, SessionCtx } from '@solus/contracts/types'
import { actorFor } from '../../../admission/actor'
import { recordScopeOf } from '../../../admission/principal'
import { assertToolMay } from '../../../admission/workspace-tool-authority'
import { getSessionRecord } from '../../../data/sessions/session-records'
import { LOCAL_ORGANIZATION_ID } from '../../../host/machine-kind'
import type { ReviewGuideJobs } from '../../../review/guide-jobs'
import { requestPrGuides, type PrGuideRequest, type PrGuideStart } from '../../../review/guide-warmer'
import { REVIEW_GUIDE_ARTIFACT_NAME, reviewGuideMarkdown } from '../../../review/guide-artifact'
import { readPrGuide } from '../../../review/pr-guide-store'
import type { SessionRuntime } from '../../session-runtime'
import type { AgentDispatcher } from '../agent-runner'
import { assertMayWritePullRequest, environmentFields, locatePullRequest, pullRequestTool, targetFields, targetNumber, type ToolSession } from './pull-request-tools'

export interface PullRequestGuideToolHost {
  guides: ReviewGuideJobs
  dispatcher: AgentDispatcher & Pick<SessionRuntime, 'seatForTurn'>
  servesExecution(): boolean
  projectOf(sessionId: string): string | undefined
}

let host: PullRequestGuideToolHost | undefined
export function installPullRequestGuideToolHost(next: PullRequestGuideToolHost): void {
  host = next
}

function guideHost(): PullRequestGuideToolHost {
  if (!host) throw new Error('Review guides are not available on this host.')
  return host
}

async function guideSession(session: ToolSession): Promise<SessionCtx> {
  const project = (session.sessionId && guideHost().projectOf(session.sessionId)) || session.cwd
  const record = session.sessionId ? await getSessionRecord(recordScopeOf(session.principal), session.sessionId) : null
  return {
    sessionId: '', provider: null, agentSessionId: null, status: 'idle',
    workingDirectory: project, projectPath: project, projectId: null,
    preferredModel: null, reasoningEffort: 'medium', contextWindow: null, fastMode: false, permissionMode: 'supervised',
    gitContext: null, worktreeBaseBranch: null, worktreeRepositories: null, readOnlyReason: null,
    organizationId: record?.organizationId ?? LOCAL_ORGANIZATION_ID,
  }
}

function guideContext(session: SessionCtx): IpcContext {
  return {
    session,
    statusBar: {
      workingDirectory: session.workingDirectory, activeAgent: DEFAULT_EXECUTION_PREFERENCES.reviewAgent, permissionMode: session.permissionMode,
      model: '', reasoningEffort: session.reasoningEffort, defaultReasoningEffort: session.reasoningEffort,
      reasoningLevels: [], supportsFastMode: false, fastMode: false, contextWindows: [],
    },
  }
}

function startResult(start: PrGuideStart) {
  if ('error' in start) return start
  const { number, joined, instructionsDropped, status } = start
  return instructionsDropped ? { number, joined, instructionsDropped, ...runState(status) } : { number, joined, ...runState(status) }
}

function runState(event: ReviewGuideStatusEvent) {
  const { status, headSha, baseSha, step, error, generatedAt } = event
  return { status, headSha, baseSha: baseSha ?? null, step: step ?? null, error: error ?? null, generatedAt: generatedAt ?? null }
}

function guideBody(guide: ReviewGuide) {
  return {
    title: guide.title, summary: guide.summary, headSha: guide.headSha, baseSha: guide.baseSha, generatedAt: guide.generatedAt ?? null,
    sections: [...guide.sections].sort((a, b) => a.order - b.order).map((section) => ({
      title: section.title, significance: section.significance, explanation: section.explanation,
      attention: section.attention ?? null,
      files: section.files.map(({ path, additions, deletions }) => ({ path, additions, deletions })),
    })),
  }
}

const guideRead = pullRequestTool(
  'pull_request_guide_read',
  'Read the stored review guide of a PR and the state of its run. `guide` is null when there is no guide. This tool never starts a run.',
  targetFields, false, async (input, session) => {
    await assertToolMay('readGuide')
    const number = await targetNumber(session, input)
    const target = { kind: 'pr' as const, ...session.repo, number }
    const [guide, run] = await Promise.all([
      readPrGuide(target),
      guideHost().guides.status({ session: await guideSession(session) }, { target }),
    ])
    return {
      repository: `${session.repo.owner}/${session.repo.repo}`, number,
      guide: guide ? guideBody(guide) : null,
      run: run ? runState(run) : null,
    }
  },
)

const guideWrite = pullRequestTool(
  'pull_request_guide_write',
  'Start review guide runs for 1 to 20 PRs of this repository, with the review settings of the person. Returns when the runs start. A PR whose guide is being written joins that run and keeps its instructions (instructionsDropped). Read results with pull_request_guide_read.',
  {
    ...environmentFields,
    numbers: z.array(z.number().int().positive()).min(1).max(20).describe('PR numbers in this repository.'),
    instructions: z.string().trim().max(20_000).optional().describe('Review instructions for every PR in the call, as text after /review pr.'),
  },
  false, async (input, session) => {
    await assertToolMay('prGenerateGuides')
    const { guides, dispatcher, servesExecution } = guideHost()
    if (!servesExecution()) throw new Error('Review guides are off on this host: it does not run agents. Use a session on a host that does.')
    const actor = actorFor(session.principal)
    const request: PrGuideRequest = {
      dispatcher,
      seatFor: (agent) => dispatcher.seatForTurn(actor, agent),
      ctx: guideContext(await guideSession(session)),
      repo: session.repo,
      guides,
    }
    if (input.instructions) request.instructions = input.instructions
    const starts = await requestPrGuides(request, input.numbers)
    return { repository: `${session.repo.owner}/${session.repo.repo}`, runs: starts.map(startResult) }
  },
  true,
)

const guidePublish = pullRequestTool(
  'pull_request_guide_publish',
  `Publish the stored review guide of a PR on GitHub as the Markdown artifact "${REVIEW_GUIDE_ARTIFACT_NAME}", so that a reviewer on GitHub reads it. The artifact names the commit that the guide describes. describesHead is false when the PR has newer commits: write a new guide with pull_request_guide_write, then publish again. Publishing again adds a version; it does not make a second artifact.`,
  targetFields, true, async (input, session) => {
    await assertToolMay('readGuide')
    const { review } = session.provider
    if (!review.publishPullRequestArtifact) throw new Error('This code host has no pull request artifacts.')
    const pr = await locatePullRequest(session, input)
    await assertMayWritePullRequest(session, pr.number)
    const guide = await readPrGuide({ kind: 'pr', ...session.repo, number: pr.number })
    if (!guide) throw new Error(`#${pr.number} has no stored review guide. Start one with pull_request_guide_write.`)
    const { artifact, created } = await review.publishPullRequestArtifact(session.repo, pr.number, {
      name: REVIEW_GUIDE_ARTIFACT_NAME,
      format: 'markdown',
      body: reviewGuideMarkdown(guide, session.repo, pr.number),
      commitOid: guide.headSha,
    })
    return {
      repository: `${session.repo.owner}/${session.repo.repo}`, number: pr.number, url: pr.url, created,
      artifact: { number: artifact.number, name: artifact.name, commitOid: artifact.commitOid, describesHead: guide.headSha === pr.headSha },
    }
  },
)

export const pullRequestGuideTools = { guideRead, guideWrite, guidePublish }
