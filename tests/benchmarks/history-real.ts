import { test } from 'bun:test'
import { constants, copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { encodePathAsFolder, type AgentId, type IpcContext, type Message } from '@solus/contracts/types'
import { startsHistoryTurn, type ProviderHistoryPage, type SessionHistoryPage, type SessionHistoryPageRequest } from '@solus/contracts/session-history'
import { COLD_HISTORY_TURNS, INITIAL_HISTORY_TURNS, OLDER_HISTORY_TURNS, SessionHistoryReader } from '@solus/client-core/session-history-page'
import { SessionHistoryCache } from '@solus/client-core/session-history-cache'
import { OfflineCache, type OfflineCacheDatabase, type OfflineCacheEntry } from '@solus/client-core/offline-cache'
import type { AgentBackend } from '@solus/server/execution/agents/agent-backend'
import type { SessionRuntime } from '@solus/server/execution/session-runtime'
import type { SurfaceContext } from '@solus/workspace-ui/contexts/app/surface-context.svelte'
import { SvelteRunes } from './helpers/svelte-runes'

const RUNS = Number(process.env.HISTORY_BENCH_RUNS || 20)
const WARMUPS = 3
const claudeFiles = (process.env.HISTORY_BENCH_CLAUDE ?? '').split(',').filter(Boolean)
const codexFiles = (process.env.HISTORY_BENCH_CODEX ?? '').split(',').filter(Boolean)
const outputPath = process.env.HISTORY_BENCH_OUT

interface Stat { median: number; p95: number }
interface CaseResult {
  session: string
  provider: AgentId
  bytes: number
  rows: { cold: number; warm: number; fill: number; older: number; settled: number }
  ms: Record<string, Stat>
}
interface SwitchResult { from: string; to: string; older: Stat; next: Stat; both: Stat }
interface ClientResult { session: string; opens: number; writes: number; writtenBytes: number; ms: Stat }
interface PageWork { session: string; page: string; rows: number; messages: number; wireBytes: number; deflatedBytes: number; parse: Stat; convert: Stat; build: Stat }

function stat(samples: number[]): Stat {
  const sorted = [...samples].sort((a, b) => a - b)
  return { median: sorted[Math.floor(sorted.length / 2)]!, p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]! }
}

async function timed<T>(run: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const startedAt = performance.now()
  const value = await run()
  return { ms: performance.now() - startedAt, value }
}

async function measure(run: () => Promise<unknown>, prepare?: () => void): Promise<Stat> {
  const samples: number[] = []
  for (let index = 0; index < WARMUPS + RUNS; index++) {
    prepare?.()
    const { ms } = await timed(run)
    if (index >= WARMUPS) samples.push(ms)
  }
  return stat(samples)
}

interface Bench {
  provider: AgentId
  sessionId: string
  label: string
  bytes: number
  projectPath?: string
}

class HostState {
  readonly runningTurns = new Map<string, number>()
  readonly sessionsWithRun = new Set<string>()
}

test('history of the largest sessions', async () => {
  if (!claudeFiles.length && !codexFiles.length) {
    console.log('Set HISTORY_BENCH_CLAUDE and HISTORY_BENCH_CODEX to comma-separated transcript files.')
    return
  }
  const root = mkdtempSync(join(tmpdir(), 'solus-history-real-'))
  const claudeHome = join(root, 'claude')
  const codexHome = join(root, 'codex')
  const projectPath = join(root, 'project')
  mkdirSync(projectPath, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = claudeHome
  process.env.CODEX_HOME = codexHome

  const benches: Bench[] = []
  const claudeProjects = join(claudeHome, 'projects', encodePathAsFolder(projectPath))
  mkdirSync(claudeProjects, { recursive: true })
  for (const file of claudeFiles) {
    copyFileSync(file, join(claudeProjects, basename(file)), constants.COPYFILE_FICLONE)
    benches.push({ provider: 'claude-code', sessionId: basename(file, '.jsonl'), label: `claude ${basename(file).slice(0, 8)}`, bytes: statSync(file).size, projectPath })
  }
  for (const file of codexFiles) {
    const dated = /(\d{4})-(\d{2})-(\d{2})T/.exec(basename(file))
    const threadId = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl/.exec(basename(file))?.[1]
    if (!dated || !threadId) throw new Error(`Not a Codex rollout file: ${file}`)
    const directory = join(codexHome, 'sessions', dated[1]!, dated[2]!, dated[3]!)
    mkdirSync(directory, { recursive: true })
    copyFileSync(file, join(directory, basename(file)), constants.COPYFILE_FICLONE)
    benches.push({ provider: 'codex', sessionId: threadId, label: `codex ${threadId.slice(0, 8)}`, bytes: statSync(file).size })
  }

  const print = console.log
  console.log = () => {}
  console.debug = () => {}
  console.info = () => {}
  const { SessionHistory } = await import('@solus/server/execution/sessions/session-history')
  const { ClaudeBackend } = await import('@solus/server/execution/agents/claude/claude-backend')
  const { CodexBackend } = await import('@solus/server/execution/agents/codex/codex-backend')
  const { getCodexAppServerClient } = await import('@solus/server/execution/agents/codex/codex-agent')

  getCodexAppServerClient().setMaxListeners(0)
  const state = new HostState()
  const runes = new SvelteRunes()
  const codexBackends: InstanceType<typeof CodexBackend>[] = []
  const newHost = () => {
    const backends = new Map<AgentId, AgentBackend>()
    const runtime = {
      hasRun: (sessionId: string) => state.sessionsWithRun.has(sessionId) || state.runningTurns.has(sessionId),
      runningTurnStartedAt: (sessionId: string) => state.runningTurns.get(sessionId),
      backendFor: (provider: AgentId) => {
        let backend = backends.get(provider)
        if (!backend) {
          if (provider === 'codex') {
            const codex = new CodexBackend()
            codexBackends.push(codex)
            backend = codex
          } else {
            backend = new ClaudeBackend()
          }
          backends.set(provider, backend)
        }
        return backend
      },
    }
    return new SessionHistory(runtime as unknown as SessionRuntime)
  }
  const requestOf = (bench: Bench, turnLimit: number, before?: string): SessionHistoryPageRequest => ({
    sessionId: bench.sessionId, provider: bench.provider, projectPath: bench.projectPath, turnLimit, before,
  })

  const cases: CaseResult[] = []
  const switches: SwitchResult[] = []
  const clients: ClientResult[] = []
  const pageWork: PageWork[] = []
  const coldPages = new Map<string, ProviderHistoryPage>()
  const openingPages = new Map<string, Array<{ name: string; page: ProviderHistoryPage }>>()

  try {
    for (const bench of benches) {
      const importing = await timed(async () => {
        if (bench.provider === 'codex') await getCodexAppServerClient().request('thread/resume', { threadId: bench.sessionId }, 600_000)
        await newHost().loadSessionPage(requestOf(bench, COLD_HISTORY_TURNS))
      })
      const ms: Record<string, Stat> = { firstReadAfterCopy: { median: importing.ms, p95: importing.ms } }

      let host = newHost()
      ms.coldUncached = await measure(() => host.loadSessionPage(requestOf(bench, COLD_HISTORY_TURNS)), () => { host = newHost() })
      const cold = await host.loadSessionPage(requestOf(bench, COLD_HISTORY_TURNS))
      coldPages.set(bench.sessionId, cold)
      ms.coldCached = await measure(() => host.loadSessionPage(requestOf(bench, COLD_HISTORY_TURNS)))

      ms.warmUncached = await measure(() => host.loadSessionPage(requestOf(bench, INITIAL_HISTORY_TURNS)), () => { host = newHost() })
      const warm = await host.loadSessionPage(requestOf(bench, INITIAL_HISTORY_TURNS))
      const opening = [{ name: `${COLD_HISTORY_TURNS}-turn page`, page: cold }, { name: `${INITIAL_HISTORY_TURNS}-turn page`, page: warm }]
      openingPages.set(bench.sessionId, opening)

      let fillRows = 0
      let olderRows = 0
      let lastPrompt = warm.messages.findLast(startsHistoryTurn)
      if (cold.before) {
        const before = cold.before
        ms.fill = await measure(() => host.loadSessionPage(requestOf(bench, COLD_HISTORY_TURNS, before)), () => { host = newHost() })
        const fill = await host.loadSessionPage(requestOf(bench, COLD_HISTORY_TURNS, before))
        fillRows = fill.messages.length
        opening.splice(1, 0, { name: 'fill page', page: fill })
        lastPrompt ??= fill.messages.findLast(startsHistoryTurn)
        ms.older = await measure(() => host.loadSessionPage(requestOf(bench, OLDER_HISTORY_TURNS, before)), () => { host = newHost() })
        olderRows = (await host.loadSessionPage(requestOf(bench, OLDER_HISTORY_TURNS, before))).messages.length
      }

      state.sessionsWithRun.add(bench.sessionId)
      host = newHost()
      ms.backgroundWork = await measure(() => host.loadSessionPage(requestOf(bench, INITIAL_HISTORY_TURNS)))
      state.sessionsWithRun.delete(bench.sessionId)

      let settledRows = 0
      if (lastPrompt) {
        state.runningTurns.set(bench.sessionId, lastPrompt.timestamp)
        ms.runningFirstRead = await measure(() => host.loadSessionPage(requestOf(bench, INITIAL_HISTORY_TURNS)), () => { host = newHost() })
        host = newHost()
        const settled = await host.loadSessionPage(requestOf(bench, INITIAL_HISTORY_TURNS))
        settledRows = settled.messages.length
        ms.runningNextRead = await measure(() => host.loadSessionPage(requestOf(bench, INITIAL_HISTORY_TURNS)))
        ms.runningParallelPair = await measure(
          () => Promise.all([host.loadSessionPage(requestOf(bench, INITIAL_HISTORY_TURNS)), host.loadSessionPage(requestOf(bench, INITIAL_HISTORY_TURNS))]),
          () => { host = newHost() },
        )
        state.runningTurns.delete(bench.sessionId)
      }

      cases.push({
        session: bench.label, provider: bench.provider, bytes: bench.bytes,
        rows: { cold: cold.messages.length, warm: warm.messages.length, fill: fillRows, older: olderRows, settled: settledRows },
        ms,
      })
    }

    const codexBenches = benches.filter((bench) => bench.provider === 'codex')
    for (const from of codexBenches) {
      for (const to of codexBenches) {
        const before = coldPages.get(from.sessionId)?.before
        if (from === to || !before) continue
        const older: number[] = []
        const next: number[] = []
        const both: number[] = []
        for (let index = 0; index < WARMUPS + RUNS; index++) {
          const host = newHost()
          const startedAt = performance.now()
          await host.loadSessionPage(requestOf(from, OLDER_HISTORY_TURNS, before))
          const switchedAt = performance.now()
          await host.loadSessionPage(requestOf(to, COLD_HISTORY_TURNS))
          const endedAt = performance.now()
          await new Promise((resolve) => setTimeout(resolve, 300))
          if (index < WARMUPS) continue
          older.push(switchedAt - startedAt)
          next.push(endedAt - switchedAt)
          both.push(endedAt - startedAt)
        }
        switches.push({ from: from.label, to: to.label, older: stat(older), next: stat(next), both: stat(both) })
      }
    }

    for (const bench of benches) {
      const cold = coldPages.get(bench.sessionId)
      if (!cold?.messages.length) continue
      const blocks: NonNullable<SessionHistoryPage['historyBlocks']> = []
      for (const message of cold.messages) {
        const last = blocks.at(-1)
        if (!last || startsHistoryTurn(message)) blocks.push({ hash: `block-${blocks.length}`, count: 1 })
        else last.count++
      }
      const wire = JSON.parse(JSON.stringify(cold.messages)) as SessionHistoryPage['messages']
      const stored = new Map<string, OfflineCacheEntry & { payload: string }>()
      let writes = 0
      let writtenBytes = 0
      const database: OfflineCacheDatabase = {
        get: async (_kind, _hostId, key) => stored.get(key) ?? null,
        put: async (_kind, _hostId, entry) => {
          writes++
          writtenBytes += entry.bytes
          stored.set(entry.key, entry)
        },
        delete: async (_kind, _hostId, keys) => { for (const key of keys) stored.delete(key) },
        entries: async () => [...stored.values()].map(({ key, bytes, updatedAt }) => ({ key, bytes, updatedAt })),
        deleteHost: async () => { stored.clear() },
      }
      const cache = new SessionHistoryCache()
      cache.attachStorage(new OfflineCache(database))
      const reader = new SessionHistoryReader(cache, 0)
      const api = {
        loadSessionPage: async (request: SessionHistoryPageRequest): Promise<SessionHistoryPage> => {
          const known = new Set(request.knownHistoryBlocks)
          return blocks.every((block) => known.has(block.hash))
            ? { messages: [], before: cold.before, historyBlocks: blocks.map((block) => ({ ...block, reused: true as const })) }
            : { messages: wire, before: cold.before, historyBlocks: blocks }
        },
      }
      const request = requestOf(bench, COLD_HISTORY_TURNS)
      await reader.open(api, 'bench-host', request)
      writes = 0
      writtenBytes = 0
      const samples: number[] = []
      for (let index = 0; index < 100; index++) samples.push((await timed(() => reader.open(api, 'bench-host', request))).ms)
      await new Promise((resolve) => setTimeout(resolve, 20))
      clients.push({ session: bench.label, opens: 100, writes, writtenBytes, ms: stat(samples) })
    }

    const { projectSessionHistory } = await import('@solus/server/data/sessions/result-projection')
    const { deferSessionToolInputs } = await import('@solus/server/data/sessions/session-tool-inputs')
    const { storePromptImages } = await import('@solus/server/data/assets/transcript-images')
    const { materializeSessionTranscript } = await import('@solus/workspace-ui/contexts/workspace/session-transcript')
    const surface = {
      planStore: { upsertFromHistory: () => '' },
      worksStore: { works: {}, get: () => undefined },
    } as unknown as SurfaceContext
    const turns = SvelteRunes.file('packages/workspace-ui/src/components/conversation/lib/turns.ts')
    const artifacts = SvelteRunes.file('packages/workspace-ui/src/components/conversation/lib/artifact-revisions.ts')
    const navigation = runes.source('navigation', 'packages/workspace-ui/src/components/conversation/lib/transcript-navigation.ts', { './turns': turns })
    const transcriptTurns = runes.source('transcript-turns', 'packages/workspace-ui/src/components/conversation/lib/transcript-turns.svelte.ts', {
      './turns': turns, './transcript-navigation': navigation, './artifact-revisions': artifacts,
      '../agent-conversation/lib/agent-conversation': SvelteRunes.file('packages/workspace-ui/src/components/conversation/agent-conversation/lib/agent-conversation.ts'),
    })
    const { buildTurns } = await import(runes.module('build-turns', `
      import { flushSync } from 'svelte'
      import { createArtifactRevisionIndexer } from ${JSON.stringify(artifacts)}
      import { TranscriptTurns } from ${JSON.stringify(transcriptTurns)}

      export function buildTurns(messages) {
        const state = $state({ messages })
        const transcript = new TranscriptTurns(() => state.messages, () => false)
        const index = createArtifactRevisionIndexer()
        let sink = 0
        const dispose = $effect.root(() => {
          const keys = $derived(transcript.turns.map((turn) => turn.id))
          const revisions = $derived(index(transcript.segments.flatMap((segment) => segment.artifacts)))
          $effect(() => { sink += keys.length + revisions.size })
        })
        flushSync()
        dispose()
        return sink
      }
    `)) as { buildTurns(messages: Message[]): number }
    for (const bench of benches) {
      for (const { name, page } of openingPages.get(bench.sessionId) ?? []) {
        const stored = storePromptImages(page.messages.map((row) => ({ ...row })), join(root, 'assets'))
        const wire = JSON.stringify(deferSessionToolInputs(projectSessionHistory(stored)))
        const convert = (rows: SessionHistoryPage['messages']) => materializeSessionTranscript(surface, {
          sessionId: bench.sessionId, loadPath: projectPath, displayCwd: projectPath, provider: bench.provider, serverId: 'bench-host',
          ctx: { session: { sessionId: bench.sessionId } } as unknown as IpcContext,
        }, { messages: rows, before: page.before }).messages
        const parse = await measure(async () => JSON.parse(wire))
        const rows = JSON.parse(wire) as SessionHistoryPage['messages']
        const converting = await measure(async () => convert(rows))
        const messages = convert(rows)
        let unbuilt = messages
        const build = await measure(async () => buildTurns(unbuilt), () => { unbuilt = convert(rows) })
        pageWork.push({
          session: bench.label, page: name, rows: page.messages.length, messages: messages.length,
          wireBytes: Buffer.byteLength(wire), deflatedBytes: deflateRawSync(wire).length,
          parse, convert: converting, build,
        })
      }
    }
  } finally {
    for (const backend of codexBackends) backend.shutdown()
    runes.dispose()
    rmSync(root, { recursive: true, force: true })
  }

  const f = (value: Stat | undefined) => value ? `${value.median.toFixed(2)} / ${value.p95.toFixed(2)}` : '-'
  const lines = [
    `History reads of real sessions. Host time in ms, median / P95 of ${RUNS} runs.`,
    '',
    '| Session | MiB | Rows cold / warm / settled | Cold | Cold cached | Warm | Fill | Older | Background work | Running first | Running next | Running pair |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...cases.map((row) => `| ${row.session} | ${(row.bytes / 1048576).toFixed(1)} | ${row.rows.cold} / ${row.rows.warm} / ${row.rows.settled} | ${f(row.ms.coldUncached)} | ${f(row.ms.coldCached)} | ${f(row.ms.warmUncached)} | ${f(row.ms.fill)} | ${f(row.ms.older)} | ${f(row.ms.backgroundWork)} | ${f(row.ms.runningFirstRead)} | ${f(row.ms.runningNextRead)} | ${f(row.ms.runningParallelPair)} |`),
    '',
    '| Codex switch | Older page | Next session | Both |',
    '|---|---|---|---|',
    ...switches.map((row) => `| ${row.from} to ${row.to} | ${f(row.older)} | ${f(row.next)} | ${f(row.both)} |`),
    '',
    '| Client reopen, page not changed | Opens | Storage writes | MiB written | Open |',
    '|---|---|---|---|---|',
    ...clients.map((row) => `| ${row.session} | ${row.opens} | ${row.writes} | ${(row.writtenBytes / 1048576).toFixed(2)} | ${f(row.ms)} |`),
    '',
    '| Client work on a page, no DOM | Page | Rows | Messages | Wire KiB | Deflated KiB | Parse | Convert | Build turns |',
    '|---|---|---|---|---|---|---|---|---|',
    ...pageWork.map((row) => `| ${row.session} | ${row.page} | ${row.rows} | ${row.messages} | ${(row.wireBytes / 1024).toFixed(1)} | ${(row.deflatedBytes / 1024).toFixed(1)} | ${f(row.parse)} | ${f(row.convert)} | ${f(row.build)} |`),
  ]
  print(lines.join('\n'))
  if (outputPath) writeFileSync(outputPath, JSON.stringify({ runs: RUNS, cases, switches, clients, pageWork }, null, 2))
}, 1_800_000)
