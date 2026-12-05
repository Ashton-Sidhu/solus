import { z } from 'zod'
import type { AtlassianApiTokenInput, AtlassianProduct } from './atlassian'

export const atlassianApiTokenCredentialSchema = z.object({
  kind: z.literal('apiToken'),
  siteUrl: z.string(),
  cloudId: z.string(),
  siteName: z.string().optional(),
  products: z.array(z.literal('jira')),
  email: z.string(),
  apiToken: z.string(),
  apiBase: z.enum(['site', 'gateway']),
})
export type AtlassianApiTokenCredential = z.infer<typeof atlassianApiTokenCredentialSchema>

export class AtlassianApiTokenError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AtlassianApiTokenError'
  }
}

const PROBE_TIMEOUT_MS = 15_000
const PRODUCTS: AtlassianProduct[] = ['jira']

const PRODUCT_PROBES = {
  jira: '/rest/api/3/myself',
} satisfies Record<AtlassianProduct, string>

const tenantInfoSchema = z.object({ cloudId: z.string().min(1) })

export function atlassianSiteOriginOf(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) throw new AtlassianApiTokenError('Enter your Atlassian site, for example acme.atlassian.net.')
  const withHost = trimmed.includes('.') || trimmed.includes('/') ? trimmed : `${trimmed}.atlassian.net`
  let url: URL
  try {
    url = new URL(/^[a-z]+:\/\//i.test(withHost) ? withHost : `https://${withHost}`)
  } catch {
    throw new AtlassianApiTokenError(`"${trimmed}" is not an Atlassian site address.`)
  }
  if (url.protocol !== 'https:') throw new AtlassianApiTokenError('The Atlassian site address must use https.')
  return url.origin
}

export function atlassianApiTokenAuthorization(credential: Pick<AtlassianApiTokenCredential, 'email' | 'apiToken'>): string {
  const bytes = new TextEncoder().encode(`${credential.email}:${credential.apiToken}`)
  return `Basic ${btoa(String.fromCharCode(...bytes))}`
}

export function atlassianApiTokenBaseUrl(
  credential: Pick<AtlassianApiTokenCredential, 'apiBase' | 'siteUrl' | 'cloudId'>,
  product: AtlassianProduct,
): string {
  return credential.apiBase === 'site' ? credential.siteUrl : `https://api.atlassian.com/ex/${product}/${credential.cloudId}`
}

export interface AtlassianApiTokenCheck {
  fetch: typeof fetch
  product?: AtlassianProduct
  allowsSite?: (origin: string) => boolean
}

export async function checkAtlassianApiToken(
  input: AtlassianApiTokenInput,
  check: AtlassianApiTokenCheck,
): Promise<AtlassianApiTokenCredential> {
  const siteUrl = atlassianSiteOriginOf(input.siteUrl)
  if (check.allowsSite && !check.allowsSite(siteUrl)) {
    throw new AtlassianApiTokenError(`${siteUrl} is not an Atlassian Cloud site Solus can reach.`)
  }
  const email = input.email.trim()
  const apiToken = input.apiToken.trim()
  if (!email || !apiToken) throw new AtlassianApiTokenError('Enter the email of your Atlassian account and an API token.')

  const tenant = await check.fetch(`${siteUrl}/_edge/tenant_info`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    .catch(() => null)
  const parsed = tenant?.ok ? tenantInfoSchema.safeParse(await tenant.json().catch(() => null)) : null
  if (!parsed?.success) throw new AtlassianApiTokenError(`Solus could not find an Atlassian Cloud site at ${siteUrl}.`)
  const cloudId = parsed.data.cloudId
  const productsToCheck = check.product ? [check.product] : PRODUCTS

  for (const apiBase of ['site', 'gateway'] as const) {
    const candidate: AtlassianApiTokenCredential = { kind: 'apiToken', siteUrl, cloudId, products: [], email, apiToken, apiBase }
    const reached = await Promise.all(productsToCheck.map(async (product) => {
      const response = await check.fetch(`${atlassianApiTokenBaseUrl(candidate, product)}${PRODUCT_PROBES[product]}`, {
        headers: { authorization: atlassianApiTokenAuthorization(candidate), accept: 'application/json' },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      }).catch(() => null)
      return response?.ok === true
    }))
    const products = productsToCheck.filter((_, index) => reached[index])
    if (products.length > 0) return { ...candidate, products }
  }
  throw new AtlassianApiTokenError(`Atlassian did not accept this email and API token for ${siteUrl}.`)
}
