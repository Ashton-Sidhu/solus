import { z } from 'zod'

const MAX_ENTRIES = 600
const MAX_TEXT_LENGTH = 1_000_000

const notModifiedSchema = z.object({ status: z.literal(304) })
const largeTextSchema = z.string().min(MAX_TEXT_LENGTH + 1)

export interface ConditionalResponse {
  headers: { etag?: string }
  data: unknown
}

export class ConditionalReads<Response extends ConditionalResponse> {
  private readonly entries = new Map<string, { etag: string; response: Response }>()

  async read(key: string, send: (etag: string | null) => Promise<Response>): Promise<Response> {
    const remembered = this.entries.get(key)
    try {
      const response = await send(remembered?.etag ?? null)
      this.remember(key, response)
      return response
    } catch (error) {
      if (!remembered || !notModifiedSchema.safeParse(error).success) throw error
      this.entries.delete(key)
      this.entries.set(key, remembered)
      return structuredClone(remembered.response)
    }
  }

  private remember(key: string, response: Response): void {
    this.entries.delete(key)
    const etag = response.headers.etag
    if (!etag || largeTextSchema.safeParse(response.data).success) return
    this.entries.set(key, { etag, response: structuredClone(response) })
    const oldest = this.entries.keys().next()
    if (this.entries.size > MAX_ENTRIES && !oldest.done) this.entries.delete(oldest.value)
  }
}
