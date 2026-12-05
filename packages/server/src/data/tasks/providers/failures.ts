import { z } from 'zod'
import { ISSUES_AUTH_ERROR_PREFIX, type IssueSourceHealth } from '@solus/contracts/task-types'
import { GitHubReauthRequiredError } from '../../../providers/github/octokit'
import { JiraRequestError, TaskProviderError } from './types'

export interface ProviderFailure {
  health: Exclude<IssueSourceHealth, 'ok'>
  message: string
}

const statusSchema = z.object({ status: z.number() })
const graphqlErrorsSchema = z.object({ errors: z.array(z.object({ type: z.string().optional() })) })

export function isInsufficientScopes<Failure>(error: Failure): boolean {
  const graphql = graphqlErrorsSchema.safeParse(error)
  return graphql.success && graphql.data.errors.some((entry) => entry.type === 'INSUFFICIENT_SCOPES')
}

export function classifyProviderFailure<Failure>(error: Failure): ProviderFailure {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof TaskProviderError) return { health: error.health, message }
  if (message === 'GitHub is not connected') return { health: 'not_connected', message: 'Connect GitHub to read these tasks.' }
  if (error instanceof GitHubReauthRequiredError) return { health: 'reconnect', message }
  const graphql = graphqlErrorsSchema.safeParse(error)
  const errorTypes = graphql.success ? graphql.data.errors.map((entry) => entry.type) : []
  if (isInsufficientScopes(error)) {
    return { health: 'reconnect', message: 'Connect GitHub again to give Solus the permission that GitHub Projects need.' }
  }
  if (errorTypes.includes('FORBIDDEN') || errorTypes.includes('NOT_FOUND')) return { health: 'no_access', message }
  const status = error instanceof JiraRequestError ? error.status : statusSchema.safeParse(error).data?.status
  if (status === 401) return { health: 'reconnect', message }
  if (status === 403 || status === 404) return { health: 'no_access', message }
  return { health: 'error', message }
}

export function taskWriteError<Failure>(error: Failure): Error {
  const { health, message } = classifyProviderFailure(error)
  if (health !== 'not_connected' && health !== 'reconnect') return error instanceof Error ? error : new Error(message)
  return new Error(message.startsWith(ISSUES_AUTH_ERROR_PREFIX) ? message : `${ISSUES_AUTH_ERROR_PREFIX}${message}`)
}
