export const PRODUCT_FEEDBACK_OWNER = 'Ashton-Sidhu'

export const PRODUCT_FEEDBACK_REPO = 'solus'

export const PRODUCT_FEEDBACK_REPOSITORY = `${PRODUCT_FEEDBACK_OWNER}/${PRODUCT_FEEDBACK_REPO}`

export const PRODUCT_FEEDBACK_TITLE_MAX = 120

export const PRODUCT_FEEDBACK_URL_MAX = 7_500

export interface ProductFeedbackAsk {
  title: string
  body: string
  /** The GitHub account Send files the issue as; absent when the host has no working GitHub connection. */
  login?: string
}

const FACTS_SEPARATOR = '\n\n---\n'

export function productFeedbackBody(report: string, facts: readonly string[]): string {
  return `${report.trim()}${FACTS_SEPARATOR}Solus ${facts.join(' · ')}`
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
