import { z } from 'zod'
import {
  PRODUCT_FEEDBACK_REPOSITORY,
  PRODUCT_FEEDBACK_TITLE_MAX,
  PRODUCT_FEEDBACK_URL_MAX,
  parseProductFeedbackAnswers,
  productFeedbackBody,
  productFeedbackIssueUrl,
  type ProductFeedbackAsk,
} from '@solus/contracts/product-feedback'
import { appVersion, isPackagedRuntime } from '../../../platform/paths'
import { fileProductFeedback, productFeedbackSender } from '../../../providers/github/product-feedback'
import { answerToolQuestionWith } from '../../sessions/input-requests'
import type { AgentTool, AgentToolContext } from './agent-tool'

const productFeedbackFields = {
  title: z.string().min(1).max(PRODUCT_FEEDBACK_TITLE_MAX).describe('A short issue title that names the problem or the idea.'),
  body: z.string().min(1).max(6_000).describe('The report in Markdown: what happened, what the person expected, and the steps to reproduce it when known.'),
}

export interface ProductFeedbackFacts {
  version: string
  platform: string
  provider: string
  login?: string
}

export function productFeedbackAsk(input: { title: string; body: string }, facts: ProductFeedbackFacts): ProductFeedbackAsk {
  const ask: ProductFeedbackAsk = {
    title: input.title.trim(),
    body: productFeedbackBody(input.body, [facts.version, facts.platform, facts.provider]),
  }
  if (facts.login) ask.login = facts.login
  return ask
}

async function askOnCard(context: AgentToolContext, questionId: string, ask: ProductFeedbackAsk): Promise<Record<string, string> | null> {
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
      kind: 'product-feedback',
      productFeedback: ask,
      questions: [{ header: 'Send feedback', question: ask.title, options: [], multiSelect: false }],
    })
  })
  context.emit({ type: 'permission_resolved', questionId })
  return answers
}

export const productFeedbackAgentTool: AgentTool<typeof productFeedbackFields> = {
  name: 'solus_feedback',
  description: `Send feedback about Solus itself (a bug, a problem, or an idea) to the Solus developers. Use it only when the person asks to report something about Solus, the app. Write the report from their words and this session. Leave out secrets, tokens, personal details, file contents, private paths, and code from their projects. Solus adds its version and platform. The person reviews the exact report on a card for a public GitHub issue in ${PRODUCT_FEEDBACK_REPOSITORY}. With a GitHub connection on this host, Send files it with their account; without one, the card opens the issue on GitHub and they submit it there. Result: sent with the issue URL, opened, or declined. Declined: nothing was sent; change the report only when the person asks.`,
  inputFields: productFeedbackFields,
  requiresApproval: false,
  isOffered: isPackagedRuntime,
  async execute(input, context) {
    if (!context.sessionId()) return { ok: false, text: 'solus_feedback needs a Solus session.' }
    if (!input.title.trim() || !input.body.trim()) return { ok: false, text: 'solus_feedback needs a title and a body.' }
    const sender = await productFeedbackSender()
    const ask = productFeedbackAsk(input, { version: appVersion(), platform: process.platform, provider: context.provider, login: sender?.login })
    if (!sender && productFeedbackIssueUrl(ask).length > PRODUCT_FEEDBACK_URL_MAX) {
      return { ok: false, text: 'The report is too long for a GitHub issue link. No card was shown. Make it shorter and call again.' }
    }
    const answers = await askOnCard(context, `product-feedback-${crypto.randomUUID()}`, ask)
    if (!answers) return { ok: false, text: 'The run stopped before the person answered. Nothing was sent.' }
    if (parseProductFeedbackAnswers(answers).status === 'declined') {
      return { ok: true, text: JSON.stringify({ status: 'declined', note: 'The person declined. Nothing was sent.' }) }
    }
    if (!sender) {
      return { ok: true, text: JSON.stringify({ status: 'opened', note: `Solus opened a new issue page in ${PRODUCT_FEEDBACK_REPOSITORY} on GitHub with the report. The person submits it there.` }) }
    }
    try {
      const issue = await fileProductFeedback(sender, ask)
      return { ok: true, text: JSON.stringify({ status: 'sent', issue: issue.url, note: `Filed as issue #${issue.number} in ${PRODUCT_FEEDBACK_REPOSITORY}. Give the person the link.` }) }
    } catch (error) {
      return { ok: false, text: `The person approved the report, but GitHub did not accept it: ${error instanceof Error ? error.message : String(error)}. Nothing was filed.` }
    }
  },
}
