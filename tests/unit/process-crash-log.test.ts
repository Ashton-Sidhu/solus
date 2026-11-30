import { expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { logFilePath, logProcessCrashes } from '@solus/server/logger'

// WHY: a server that dies on an uncaught error prints its stack only to stderr,
// and a background service may not keep stderr. A Windows host crashed every
// minute for a day and its log file showed nothing. The crash must reach the log
// file, and the process must still end, as Node would end it.

function crashingProcess() {
  const events = new EventEmitter()
  const exits: number[] = []
  return { events, exits, target: { on: events.on.bind(events), exit: (code: number) => { exits.push(code) } } }
}

for (const [event, kind] of [['uncaughtException', 'uncaught_exception'], ['unhandledRejection', 'unhandled_rejection']] as const) {
  test(`an error from ${event} is in the log file, and the process ends with code 1`, () => {
    const crash = crashingProcess()
    logProcessCrashes(crash.target)
    crash.events.emit(event, new Error(`boom from ${event}`))

    expect(crash.exits).toEqual([1])
    const entry = readFileSync(logFilePath(), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { msg: string; kind?: string; error?: string; stack?: string })
      .find((line) => line.msg === 'process_crashed' && line.kind === kind)
    expect(entry?.error).toBe(`boom from ${event}`)
    expect(entry?.stack).toContain('process-crash-log.test.ts')
  })
}
