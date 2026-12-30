import { z } from 'zod'
import type { Account } from '../agents/codex/generated/v2/Account'

export const claudeAccountSchema = z.object({
  loggedIn: z.boolean(),
  email: z.string().nullish(),
  subscriptionType: z.string().nullish(),
  planTier: z.string().nullish(),
  authMethod: z.string().nullish(),
  apiProvider: z.string().nullish(),
})

const CLAUDE_API_PROVIDERS = new Map([['bedrock', 'Amazon Bedrock'], ['vertex', 'Google Vertex AI'], ['foundry', 'Microsoft Foundry']])
const CLAUDE_AUTH_METHODS = new Map([['api_key', 'API key'], ['api_key_helper', 'API key'], ['oauth_token', 'Access token']])

const CODEX_PLANS = {
  free: 'ChatGPT Free',
  go: 'ChatGPT Go',
  plus: 'ChatGPT Plus',
  pro: 'ChatGPT Pro',
  prolite: 'ChatGPT Pro Lite',
  team: 'ChatGPT Team',
  self_serve_business_usage_based: 'ChatGPT Business',
  business: 'ChatGPT Business',
  ent26: 'ChatGPT Enterprise',
  enterprise_cbp_usage_based: 'ChatGPT Enterprise',
  enterprise: 'ChatGPT Enterprise',
  edu: 'ChatGPT Edu',
  unknown: 'ChatGPT',
} as const satisfies Record<Extract<Account, { type: 'chatgpt' }>['planType'], string>

export function claudeAccountType(account: z.infer<typeof claudeAccountSchema>): string | null {
  if (!account.loggedIn) return null
  const cloud = CLAUDE_API_PROVIDERS.get(account.apiProvider ?? '')
  if (cloud) return cloud
  const plan = account.planTier?.trim() || account.subscriptionType?.trim()
  if (plan) return `Claude ${plan.split(/[\s_]+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')}`
  return CLAUDE_AUTH_METHODS.get(account.authMethod ?? '') ?? null
}

export function codexAccountType(account: Account | null): string | null {
  switch (account?.type) {
    case 'chatgpt': return CODEX_PLANS[account.planType] ?? 'ChatGPT'
    case 'apiKey': return 'API key'
    case 'amazonBedrock': return 'Amazon Bedrock'
    default: return null
  }
}
