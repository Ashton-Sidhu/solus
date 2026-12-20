import { PRODUCT_FEEDBACK_OWNER, PRODUCT_FEEDBACK_REPO } from '@solus/contracts/product-feedback'
import { createLogger } from '../../logger'
import { githubCredentials } from './credentials'
import type { GitHubClient } from './octokit'

const log = createLogger('main', 'product-feedback')

export interface ProductFeedbackSender {
  client: GitHubClient
  login: string
}

export async function productFeedbackSender(): Promise<ProductFeedbackSender | null> {
  const clients = await githubCredentials().clients('github.com').catch(() => [])
  for (const client of clients) {
    try {
      const { data } = await client.rest.users.getAuthenticated()
      return { client, login: data.login }
    } catch (error) {
      log.info('product_feedback_credential_rejected', { source: client.credential.source, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return null
}

export async function fileProductFeedback(sender: ProductFeedbackSender, issue: { title: string; body: string }): Promise<{ number: number; url: string }> {
  const { data } = await sender.client.rest.issues.create({ owner: PRODUCT_FEEDBACK_OWNER, repo: PRODUCT_FEEDBACK_REPO, title: issue.title, body: issue.body })
  log.info('product_feedback_filed', { number: data.number, source: sender.client.credential.source })
  return { number: data.number, url: data.html_url }
}
