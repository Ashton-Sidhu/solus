import { z } from 'zod'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import { resolveRepoRoot } from '../../../git/git-helpers'
import { resolveHomePath } from '../../../platform/paths'
import { readPullRequestWatches, stopPullRequestWatch } from '../../../data/sessions/pull-request-watches'
import { workspaceToolContext } from '../../../data/workspace/tool-context'
import { startSessionPullRequestWatch, type WatchStartOutcome } from '../../../prs/start-pull-request-watch'
import type { AgentTool, AgentToolResult } from './agent-tool'
import { checkoutPullRequest } from './pull-request-tools'
import { linkCallerPullRequest, namedPullRequest, type SessionLinkCtx } from './session-link-tools'
import { serviceRunRepositoryProblem } from '../../service-runs/service-run-tools'


const DESCRIPTION =
  "Watch a pull request linked to this session: Solus reads it in the background and wakes you with a message when a check fails, every required check passes (and once more when the other checks still running then pass), no check reports for 15 minutes, someone comments or reviews, the branch starts to conflict, or the pull request merges or closes. After you call it, end your turn; do not poll with gh, sleep, or a watch loop. Pass watching=false to stop, and stop the watch before you hand the work back. A watch ends by itself when the pull request merges or closes, or when the session is stopped or settled."

const fields = {
  pull_request: z.string().optional().describe("The pull request number, or its GitHub URL. Default: this branch's PR."),
  watching: z.boolean().optional().describe('false stops the watch. Defaults to true.'),
}
const inputSchema = z.object(fields)

async function watchPullRequest(input: z.output<typeof inputSchema>, ctx: SessionLinkCtx): Promise<AgentToolResult> {
  const sessionId = ctx.sessionId
  if (!sessionId) return { ok: false, text: 'watch_pull_request needs a calling session, and this session has no id yet.' }
  const projectKey = await resolveRepoRoot(ctx.cwd) ?? ctx.cwd
  const named = input.pull_request === undefined ? "this branch's pull request" : `pull request "${input.pull_request}"`
  let identity: Awaited<ReturnType<typeof namedPullRequest>>
  try {
    identity = input.pull_request === undefined
      ? pullRequestIdentityOf((await checkoutPullRequest(ctx.cwd)).url)
      : await namedPullRequest(projectKey, input.pull_request)
  } catch (error) {
    return { ok: false, text: `watch_pull_request could not read ${named}: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!identity) return { ok: false, text: `watch_pull_request could not find ${named}. Pass its number or URL.` }
  const label = `pull request #${identity.number} (${identity.repository})`
  const problem = input.watching === false ? null : serviceRunRepositoryProblem(sessionId, identity.repository)
  if (problem) return { ok: false, text: problem }

  if (input.watching === false) {
    if (await stopPullRequestWatch(sessionId, identity.repository, identity.number)) return { ok: true, text: `Stopped watching ${label}.` }
    const watched = (await readPullRequestWatches([sessionId])).map((watch) => `#${watch.number} (${watch.repository})`)
    return { ok: true, text: `This session was not watching ${label}.${watched.length ? ` It still watches ${watched.join(', ')}.` : ''}` }
  }

  let outcome = await startSessionPullRequestWatch(sessionId, identity.repository, identity.number)
  if (outcome === 'not-linked') {
    const linked = await linkCallerPullRequest(ctx, () => workspaceToolContext(sessionId), projectKey, { target_id: identity.url })
    if (!linked.ok) return linked
    outcome = await startSessionPullRequestWatch(sessionId, identity.repository, identity.number)
  }
  return outcomeResult(outcome, label)
}

function outcomeResult(outcome: WatchStartOutcome, label: string): AgentToolResult {
  switch (outcome) {
    case 'started': return { ok: true, text: `Watching ${label}. End your turn now; Solus wakes you when something changes.` }
    case 'already-watching': return { ok: true, text: `Already watching ${label}. End your turn; Solus wakes you when something changes.` }
    case 'session-settled': return { ok: false, text: 'This session is settled, so nothing would act on what a watch finds. Make the session active first.' }
    case 'not-linked': return { ok: false, text: `${label} could not be linked to this session, so it cannot be watched.` }
    default: return { ok: false, text: `${label} is ${outcome}, so there is nothing to watch.` }
  }
}

export const watchPullRequestAgentTool: AgentTool<typeof fields> = {
  name: 'watch_pull_request',
  description: DESCRIPTION,
  inputFields: fields,
  requiresApproval: false,
  execute: async (args, context) => watchPullRequest(inputSchema.parse(args), {
    cwd: resolveHomePath(context.cwd), sessionId: context.sessionId(), agentProvider: context.provider,
  }),
}
