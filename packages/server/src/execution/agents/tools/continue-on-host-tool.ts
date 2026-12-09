import { z } from 'zod'
import { parseContinueHostAnswers, type ContinueHostAsk, type SessionContinuationTarget } from '@solus/contracts/session-continuation'
import type { Actor } from '../../../admission/actor'
import type { SessionContinuations } from '../../sessions/session-continuations'
import { answerToolQuestionWith } from '../../sessions/input-requests'
import type { AgentTool, AgentToolContext } from './agent-tool'

export interface ContinueOnHostToolHost {
  continuations: Pick<SessionContinuations, 'continue'>
  targets(sessionId: string, actor: Actor): Promise<SessionContinuationTarget[]>
  actorOfSession(sessionId: string): Actor
}

let host: ContinueOnHostToolHost | null = null
export function setContinueOnHostTool(next: ContinueOnHostToolHost | null): void { host = next }

const FILLER = new Set(['my', 'the', 'a', 'an', 'on', 'to', 'other', 'another', 'host', 'machine', 'computer', 'box', 'server', 'device', 'one'])
const OS_WORDS = new Map<string, SessionContinuationTarget['os']>([
  ['windows', 'windows'], ['win', 'windows'], ['pc', 'windows'],
  ['mac', 'macos'], ['macos', 'macos'], ['macbook', 'macos'], ['imac', 'macos'], ['osx', 'macos'],
  ['linux', 'linux'], ['ubuntu', 'linux'], ['debian', 'linux'], ['fedora', 'linux'],
])

export function matchContinuationTargets(targets: SessionContinuationTarget[], words: string): SessionContinuationTarget[] {
  const wanted = words.trim().toLowerCase()
  if (!wanted) return []
  const exact = targets.filter((target) => target.label.trim().toLowerCase() === wanted || target.hostId.toLowerCase() === wanted)
  if (exact.length > 0) return exact
  const tokens = wanted.split(/[^a-z0-9]+/).filter((token) => token.length > 1 && !FILLER.has(token))
  if (tokens.length === 0) return []
  return targets.filter((target) => {
    const label = target.label.toLowerCase()
    return tokens.every((token) => label.includes(token) || (OS_WORDS.has(token) && OS_WORDS.get(token) === target.os))
  })
}

async function askOnCard(context: AgentToolContext, questionId: string, ask: ContinueHostAsk, reason: string): Promise<Record<string, string> | null> {
  const answers = await new Promise<Record<string, string> | null>((answer) => {
    const stopped = (): void => { stop(); answer(null) }
    const stop = answerToolQuestionWith(questionId, (values) => {
      context.abortSignal.removeEventListener('abort', stopped)
      answer(values)
    })
    if (context.abortSignal.aborted) { stopped(); return }
    context.abortSignal.addEventListener('abort', stopped, { once: true })
    context.emit({
      type: 'question_request',
      questionId,
      kind: 'continue-host',
      continueHost: ask,
      questions: [{ header: 'Continue on another host', question: reason, options: [], multiSelect: false }],
    })
  })
  context.emit({ type: 'permission_resolved', questionId })
  return answers
}

const targetFacts = ({ hostId, label, os, reason }: SessionContinuationTarget) => ({ hostId, label, os, ...(reason && { unavailable: reason }) })

const continueOnHostFields = {
  host: z.string().max(200).optional().describe('The person\'s words for the host: a name, a label, or words such as "my Windows host". Omit to let them choose.'),
  reason: z.string().min(1).max(300).describe('Why, in one sentence; the card shows it.'),
  nextPrompt: z.string().max(20_000).optional().describe('The work that remains, as a prompt. The other host runs it when the session arrives there.'),
}

export const continueOnHostAgentTool: AgentTool<typeof continueOnHostFields> = {
  name: 'continue_on_host',
  description: 'Continue THIS session on another of the person\'s hosts: its code and history go there, and its next turn runs there. Call it instead of asking in chat; the person confirms on a card. When the person is leaving, stop at a safe point first. Put the remaining work in nextPrompt. It is not solus_session_start, which starts other sessions. After a host is chosen, end your turn at once.',
  inputFields: continueOnHostFields,
  requiresApproval: false,
  async execute(input, context) {
    const sessionId = context.sessionId()
    if (!sessionId) return { ok: false, text: 'continue_on_host needs a Solus session.' }
    if (!host) return { ok: false, text: 'Continuing on another host is not available on this host.' }
    try {
      const actor = host.actorOfSession(sessionId)
      const targets = await host.targets(sessionId, actor)
      if (targets.length === 0) return { ok: false, text: 'This host reaches no other host for the person. They can add one with solus_host_add.' }
      const reason = input.reason.trim()
      const ask: ContinueHostAsk = { reason, targets }
      if (input.host?.trim()) {
        const matches = matchContinuationTargets(targets, input.host)
        if (matches.length === 0) {
          return { ok: false, text: JSON.stringify({ continuing: false, note: `No host matches "${input.host.trim()}". No card was shown. Ask the person which host, or call again without host to let them choose.`, targets: targets.map(targetFacts) }) }
        }
        const available = matches.filter((target) => target.reason === null)
        if (matches.length === 1 && available.length === 1) ask.chosenHostId = available[0]!.hostId
        else ask.targets = matches
      }
      const questionId = `continue-host-${crypto.randomUUID()}`
      const answers = await askOnCard(context, questionId, ask, reason)
      if (!answers) return { ok: false, text: 'The run stopped before the person chose a host.' }
      const answer = parseContinueHostAnswers(answers)
      const chosen = answer?.status === 'chosen' ? targets.find((target) => target.hostId === answer.hostId && target.reason === null) : undefined
      if (!chosen) return { ok: true, text: JSON.stringify({ continuing: false, declined: true, note: 'The person declined. The session stays on this host. Do not ask again unless they ask you to.' }) }
      const continuation = await host.continuations.continue({
        sessionId, targetHostId: chosen.hostId, questionId,
        ...(input.nextPrompt?.trim() && { nextPrompt: input.nextPrompt.trim() }),
      }, actor)
      return { ok: true, text: JSON.stringify({
        continuing: true, host: targetFacts(chosen), state: continuation.state,
        note: `This session continues on ${chosen.label} when this turn ends. End your turn now: do not call another tool or change a file.`,
      }) }
    } catch (error) { return { ok: false, text: error instanceof Error ? error.message : 'Could not continue on another host.' } }
  },
}
