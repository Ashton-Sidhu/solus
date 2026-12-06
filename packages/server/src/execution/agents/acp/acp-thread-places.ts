import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { createLogger } from '../../../logger'

const log = createLogger('AcpThreadPlaces', 'acp-thread-places.ts')

const placesSchema = z.record(z.string(), z.record(z.string(), z.string())).catch({})

export class AcpThreadPlaces {
  private places: z.infer<typeof placesSchema>

  constructor(private readonly file: string) {
    this.places = AcpThreadPlaces.read(file)
  }

  private static read(file: string): z.infer<typeof placesSchema> {
    try {
      return placesSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
    } catch {
      return {}
    }
  }

  agentSession(threadId: string, place: string): string | undefined {
    return this.places[threadId]?.[place] || undefined
  }

  isForgotten(threadId: string, place: string): boolean {
    return this.places[threadId]?.[place] === ''
  }

  last(threadId: string): { place: string; agentSessionId: string } | undefined {
    const entry = Object.entries(this.places[threadId] ?? {}).filter(([, agentSessionId]) => agentSessionId).at(-1)
    return entry ? { place: entry[0], agentSessionId: entry[1] } : undefined
  }

  forget(threadId: string, place: string): void {
    this.record(threadId, place, '')
  }

  record(threadId: string, place: string, agentSessionId: string): void {
    const places = Object.entries(this.places[threadId] ?? {})
    if (places.at(-1)?.[0] === place && places.at(-1)?.[1] === agentSessionId) return
    this.places[threadId] = Object.fromEntries([...places.filter(([known]) => known !== place), [place, agentSessionId]])
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(this.places), { mode: 0o600 })
    } catch (error) {
      log.warn('acp_thread_places_write_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }
}
