import { readFile, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { createLogger } from '../logger'
import { renameRetrying } from '../platform/rename-retry'

const log = createLogger('main', 'host-uptime')
const SLOT_MS = 5 * 60_000
const SLOTS_PER_DAY = 288
const HISTORY_DAYS = 3
const historySchema = z.object({ since: z.number().int(), slots: z.array(z.number().int()) })
type History = z.infer<typeof historySchema>

export function classifyUptime(history: History, end: number): boolean | undefined {
  let online = 0
  let offline = 0
  for (let day = 1; day <= HISTORY_DAYS; day++) {
    const start = end - day * SLOTS_PER_DAY
    if (start < history.since) break
    const answered = history.slots.filter(slot => slot >= start && slot < start + SLOTS_PER_DAY).length
    if (answered >= 264) online++
    else offline++
  }
  if (online >= 2) return true
  if (offline >= 2) return false
  return undefined
}

export class HostUptime {
  private history?: History
  private timer?: ReturnType<typeof setInterval>
  private pending?: Promise<void>

  constructor(private readonly path: string) {}

  get alwaysOn(): boolean | undefined {
    return this.history && classifyUptime(this.history, Math.floor(Date.now() / SLOT_MS))
  }

  start(probe: () => Promise<boolean>): void {
    const tick = () => {
      this.pending ??= this.record(probe)
        .catch(error => log.warn('uptime_sample_failed', { error: String(error) }))
        .finally(() => { this.pending = undefined })
    }
    this.timer = setInterval(tick, SLOT_MS)
    this.timer.unref()
    tick()
  }

  async stop(): Promise<void> {
    clearInterval(this.timer)
    await this.pending
  }

  private async record(probe: () => Promise<boolean>): Promise<void> {
    if (!this.history) {
      try {
        this.history = historySchema.parse(JSON.parse(await readFile(this.path, 'utf8')))
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
    }
    const started = Date.now()
    const answered = await probe()
    const finished = Date.now()
    if (finished - started >= SLOT_MS) return
    const slot = Math.floor(finished / SLOT_MS)
    const previous = this.history
    const since = Math.min(previous?.since ?? slot, slot)
    const slots = previous?.slots.filter(value => value >= slot - HISTORY_DAYS * SLOTS_PER_DAY && value <= slot) ?? []
    if (answered && slots.at(-1) !== slot) slots.push(slot)
    if (previous && previous.since === since && slots.length === previous.slots.length && slots.at(-1) === previous.slots.at(-1)) return
    const history = { since, slots }
    const temp = this.path + '.tmp'
    await writeFile(temp, JSON.stringify(history))
    await renameRetrying(temp, this.path)
    this.history = history
  }
}
