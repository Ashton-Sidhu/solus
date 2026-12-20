export const PRODUCT_FEEDBACK_REPOSITORY = 'Ashton-Sidhu/solus'

export const PRODUCT_FEEDBACK_TITLE_MAX = 120

export const PRODUCT_FEEDBACK_URL_MAX = 7_500

export interface ProductFeedbackAsk {
  title: string
  body: string
}

const FACTS_SEPARATOR = '\n\n---\n'

export function productFeedbackBody(report: string, facts: readonly string[]): string {
  return `${report.trim()}${FACTS_SEPARATOR}Solus ${facts.join(' · ')}`
}

export interface ProductFeedbackBodyParts {
  report: string
  facts: string | null
}

export function productFeedbackBodyParts(body: string): ProductFeedbackBodyParts {
  const at = body.lastIndexOf(FACTS_SEPARATOR)
  const facts = at < 0 ? '' : body.slice(at + FACTS_SEPARATOR.length)
  if (!facts.startsWith('Solus ') || facts.includes('\n')) return { report: body, facts: null }
  return { report: body.slice(0, at), facts }
}

export type ProductFeedbackAnswer = { status: 'approved' } | { status: 'declined' }

export function productFeedbackIssueUrl(ask: ProductFeedbackAsk): string {
  const query = new URLSearchParams({ title: ask.title, body: ask.body })
  return `https://github.com/${PRODUCT_FEEDBACK_REPOSITORY}/issues/new?${query.toString()}`
}

export function productFeedbackAnswers(answer: ProductFeedbackAnswer) {
  return { status: answer.status }
}

export function parseProductFeedbackAnswers(answers: Readonly<Record<string, string>>): ProductFeedbackAnswer {
  return answers.status === 'approved' ? { status: 'approved' } : { status: 'declined' }
}
