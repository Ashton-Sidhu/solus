import { expect, mock, test } from 'bun:test'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'

mock.module('node:sqlite', () => ({ DatabaseSync }))
const { AcpBackend } = await import('@solus/server/execution/agents/acp/acp-backend')
const { antigravitySessionOfFile, exportAntigravitySession } = await import('@solus/server/execution/agents/acp/antigravity-session-files')
const { FakeAgent, FakeChild, INITIALIZE, request, temporaryDirectory, testAgent } = await import('./helpers/acp-fake-agent')
type AcpAgent = import('@solus/server/execution/agents/acp/acp-agent').AcpAgent

/**
 * agy resumes a session that another profile ran, in another folder, from a copy
 * of its own files (docs/plans/continue-on-another-host.md, "Phase 0 results").
 * Host A exports them as thread files; host B writes them into its profile and
 * resumes the same agy session. When agy refuses them, the thread goes on by handoff.
 */

/** A profile folder by its real path: agy's files are read only where no link leads (`managedPath`). */
function profileFolder(): string {
  return realpathSync(temporaryDirectory())
}

/** agy's files of `sessionId` in `profile`: its database with one step, and a transcript in its brain folder. */
function agySession(profile: string, sessionId: string): void {
  mkdirSync(join(profile, 'antigravity-acp', 'conversations'), { recursive: true })
  const database = new DatabaseSync(join(profile, 'antigravity-acp', 'conversations', `${sessionId}.db`))
  database.exec('PRAGMA journal_mode = WAL; CREATE TABLE steps (id INTEGER PRIMARY KEY, text TEXT); INSERT INTO steps (text) VALUES (\'The code word is heron.\')')
  database.close()
  mkdirSync(join(profile, 'antigravity-acp', 'brain', sessionId, '.system_generated', 'logs'), { recursive: true })
  writeFileSync(join(profile, 'antigravity-acp', 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl'), '{"turn":1}\n')
}

/** A backend on one host: its agy runs in `place`, and resumes a session only when `place` holds its database. */
function hostWith(historyDirectory: string, place: string, refuses = false, created = 0) {
  const agents: InstanceType<typeof FakeAgent>[] = []
  let sessions = created
  const agent: AcpAgent = {
    ...testAgent,
    launch: () => ({ file: 'agy', args: ['acp'], env: {}, connectionKey: place, authMethod: null, tempRoot: null, place }),
    sessionMeta: (_initialize, systemPrompt) => systemPrompt === undefined ? undefined : { systemPrompt },
    exportSession: exportAntigravitySession,
    sessionOfFile: antigravitySessionOfFile,
    placeOf: () => place,
  }
  const backend = new AcpBackend({
    agent, historyDirectory, indexMessages: () => {},
    spawnAgent: () => {
      const fake = new FakeAgent({
        initialize: () => INITIALIZE,
        'session/new': () => {
          const sessionId = `agy-${++sessions}`
          agySession(place, sessionId)
          return { sessionId, configOptions: [] }
        },
        'session/resume': (params) => {
          const sessionId = (params as { sessionId: string }).sessionId
          if (refuses || !existsSync(join(place, 'antigravity-acp', 'conversations', `${sessionId}.db`))) throw new Error(`Failed to read session ${sessionId}; retry, or load it with session/load`)
          return { configOptions: [] }
        },
        'session/prompt': (params, self) => {
          const sessionId = (params as { sessionId: string }).sessionId
          self.update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `answer in ${sessionId}` } })
          return { stopReason: 'end_turn' }
        },
      })
      agents.push(fake)
      return new FakeChild(fake) as unknown as ChildProcess
    },
  })
  backend.on('error', () => {})
  const sent = (method: string) => agents.flatMap((fake) => fake.received.filter((message) => message.method === method).map((message) => (message.params as { sessionId?: string }).sessionId))
  return { backend, sent }
}

/** Host A's turn, and the thread files it gives the session repository, as copies host B reads. */
async function threadOfHostA() {
  const profile = profileFolder()
  const hostA = hostWith(temporaryDirectory(), profile)
  await hostA.backend.startRun(request({ prompt: 'The code word is heron.', cwd: temporaryDirectory() })).runPromise
  const files = await hostA.backend.threadFiles('agy-1')
  hostA.backend.shutdown()
  return files.map((file) => ({ relativePath: file.relativePath, path: file.path, whole: file.whole }))
}

test('host A exports agy\'s own files of the session whole, and the database is a copy that opens', async () => {
  const files = await threadOfHostA()
  const native = files.filter((file) => file.relativePath.startsWith('agent/'))
  expect(native.map((file) => [file.relativePath, file.whole])).toEqual([
    ['agent/antigravity-acp/conversations/agy-1.db', true],
    ['agent/antigravity-acp/brain/agy-1/.system_generated/logs/transcript.jsonl', true],
  ])
  expect(files.some((file) => !file.relativePath.startsWith('agent/') && !file.whole)).toBe(true)
  const copy = new DatabaseSync(native[0]!.path, { readOnly: true })
  expect(copy.prepare('SELECT text FROM steps').all()).toEqual([{ text: 'The code word is heron.' }])
  copy.close()
})

test('host B imports agy\'s files into its profile and resumes the same agy session in its own folder', async () => {
  const files = await threadOfHostA()
  const profile = profileFolder()
  const hostB = hostWith(temporaryDirectory(), profile)
  const handoffs: string[] = []
  hostB.backend.on('thread-handed-off', (threadId: string) => handoffs.push(threadId))
  const result = await hostB.backend.importThread({ sessionId: 'solus-session', threadId: 'agy-1', files, cwd: temporaryDirectory() })
  expect(result.files.every((file) => file.status === 'written')).toBe(true)
  expect(readFileSync(join(profile, 'antigravity-acp', 'brain', 'agy-1', '.system_generated', 'logs', 'transcript.jsonl'), 'utf8')).toBe('{"turn":1}\n')

  await hostB.backend.startRun(request({ prompt: 'Name the code word.', cwd: temporaryDirectory(), conversation: { kind: 'resume', threadId: 'agy-1' } })).runPromise
  expect(hostB.sent('session/resume')).toEqual(['agy-1'])
  expect(hostB.sent('session/new')).toEqual([])
  expect(hostB.sent('session/prompt')).toEqual(['agy-1'])
  expect(handoffs).toEqual([])
})

test('when agy refuses the imported session, the thread goes on by handoff and says so', async () => {
  const files = await threadOfHostA()
  const hostB = hostWith(temporaryDirectory(), profileFolder(), true, 1)
  const handoffs: string[] = []
  hostB.backend.on('thread-handed-off', (threadId: string) => handoffs.push(threadId))
  await hostB.backend.importThread({ sessionId: 'solus-session', threadId: 'agy-1', files, cwd: temporaryDirectory() })

  await hostB.backend.startRun(request({ prompt: 'Name the code word.', cwd: temporaryDirectory(), conversation: { kind: 'resume', threadId: 'agy-1' } })).runPromise
  expect(hostB.sent('session/resume')).toEqual(['agy-1'])
  expect(hostB.sent('session/prompt')).toEqual(['agy-2'])
  expect(handoffs).toEqual(['agy-1'])
  // One Solus thread: the turn of host A and the turn of host B are in its history.
  expect((await hostB.backend.loadSession('agy-1')).filter((row) => row.role === 'user').map((row) => row.content)).toEqual(['The code word is heron.', 'Name the code word.'])
})
