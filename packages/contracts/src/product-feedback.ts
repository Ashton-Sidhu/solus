export const PRODUCT_FEEDBACK_OWNER = 'Ashton-Sidhu'

export const PRODUCT_FEEDBACK_REPO = 'solus'

export const PRODUCT_FEEDBACK_REPOSITORY = `${PRODUCT_FEEDBACK_OWNER}/${PRODUCT_FEEDBACK_REPO}`

export const PRODUCT_FEEDBACK_TITLE_MAX = 120

export interface ProductFeedbackAsk {
  title: string
  body: string
  login: string
}

const FACTS_SEPARATOR = '\n\n---\n'

export function productFeedbackBody(report: string, facts: readonly string[]): string {
  return `${report.trim()}${FACTS_SEPARATOR}Solus ${facts.join(' · ')}`
}

export type ProductFeedbackAnswer = { status: 'approved' } | { status: 'declined' }

export function productFeedbackAnswers(answer: ProductFeedbackAnswer) {
  return { status: answer.status }
}

export function parseProductFeedbackAnswers(answers: Readonly<Record<string, string>>): ProductFeedbackAnswer {
  return answers.status === 'approved' ? { status: 'approved' } : { status: 'declined' }
}
