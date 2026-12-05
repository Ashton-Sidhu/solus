import { z } from 'zod'

const MAX_BODY_CHARS = 16 * 1024 * 1024 + 64 * 1024
const headerValue = z.string().min(1).max(256)
export const solusApiMethodSchema = z.enum(['GET', 'POST', 'PATCH', 'PUT', 'DELETE'])

export const solusApiRequestSchema = z.strictObject({
  method: solusApiMethodSchema,
  path: z.string().max(8192).regex(/^\/[^#]*$/),
  ifMatch: headerValue.optional(),
  ifNoneMatch: headerValue.optional(),
  idempotencyKey: headerValue.optional(),
  body: z.string().max(MAX_BODY_CHARS).optional(),
})
export type SolusApiRequest = z.infer<typeof solusApiRequestSchema>

export const SOLUS_API_ORGANIZATION_HEADER = 'Solus-Organization'

export interface SolusApiResponse {
  status: number
  etag: string | null
  retryAfter: string | null
  body: string
}

export function solusApiRequestHeaders(request: SolusApiRequest): Headers {
  const headers = new Headers()
  if (request.body !== undefined) headers.set('Content-Type', 'application/json')
  if (request.ifMatch) headers.set('If-Match', request.ifMatch)
  if (request.ifNoneMatch) headers.set('If-None-Match', request.ifNoneMatch)
  if (request.idempotencyKey) headers.set('Idempotency-Key', request.idempotencyKey)
  return headers
}

export async function solusApiResponseOf(response: Response): Promise<SolusApiResponse> {
  return { status: response.status, etag: response.headers.get('ETag'), retryAfter: response.headers.get('Retry-After'), body: await response.text() }
}
