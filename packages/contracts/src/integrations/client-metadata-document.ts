import { z } from 'zod'
import published from './solus-client-metadata.json'


export const clientMetadataDocumentSchema = z.object({
  client_id: z.string().min(1),
  client_name: z.string().min(1),
  redirect_uris: z.array(z.string().min(1)).min(1),
  grant_types: z.array(z.string()).refine((grants) => grants.includes('authorization_code')).optional(),
  response_types: z.array(z.string()).refine((types) => types.includes('code')).optional(),
  token_endpoint_auth_method: z.literal('none').optional(),
})
export type ClientMetadataDocument = z.infer<typeof clientMetadataDocumentSchema>

export const SOLUS_CLIENT_METADATA: ClientMetadataDocument = clientMetadataDocumentSchema.parse(published)

export const SOLUS_CLIENT_ID_URL = SOLUS_CLIENT_METADATA.client_id

export function isClientIdUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return url.href === value
    && url.protocol === 'https:'
    && !url.username && !url.password
    && url.pathname !== '/'
    && !value.includes('?') && !value.includes('#')
}

export function namesItsUrl(document: ClientMetadataDocument, url: string): boolean {
  return isClientIdUrl(url) && document.client_id === url
}
