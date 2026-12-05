import { plugin } from 'bun'
import { Database } from 'bun:sqlite'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import type { Issue, SidebarStatus } from '@solus/contracts/task-types'
import { encodePathAsFolder, type SessionSearchResult } from '@solus/contracts/types'
import type { SidebarSessionChild } from '@solus/workspace-ui/contexts/workspace/session-sidebar.store.svelte'
import { buildPickerRows, type PickerEntry } from '@solus/workspace-ui/components/session/unified-picker/lib/picker-rows'


plugin({
  setup(build) {
    build.module('node:sqlite', () => ({ exports: { DatabaseSync: Database }, loader: 'object' }))
  },
})

const dataDir = mkdtempSync(join(tmpdir(), 'solus-picker-bench-'))
process.env.SOLUS_DATA_DIR = dataDir
const indexer = await import('@solus/server/db/session-indexer')
const search = await import('@solus/server/db/session-search')
const { closeDb, withTx } = await import('@solus/server/db')



function medianMs(fn: () => void, runs = 15, warmup = 3): number {
  for (let i = 0; i < warmup; i++) fn()
  const samples: number[] = []
  for (let i = 0; i < runs; i++) {
    const start = performance.now()
    fn()
    samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  return samples[Math.floor(samples.length / 2)]!
}

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
const rand = random(42)
const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!



const NOW = Date.UTC(2026, 8, 30)
const DAY = 86_400_000
const CWD = '/Users/bench/solus'
const PROJECT = encodePathAsFolder(CWD)

const VERBS = ['Fix', 'Add', 'Improve', 'Refactor', 'Remove', 'Investigate', 'Polish', 'Speed up', 'Document', 'Test', 'Migrate', 'Redesign']
const AREAS = [
  'session picker', 'sidebar', 'websocket', 'diff viewer', 'task board', 'automations', 'settings', 'keybindings',
  'transcript', 'preview pane', 'worktree', 'git status', 'pull request', 'review guide', 'voice dictation',
  'browser pane', 'tab strip', 'command palette', 'mobile layout', 'dark mode', 'onboarding', 'auth token',
  'rate limits', 'insights', 'folio works', 'diagram canvas', 'plan gallery', 'tray icon', 'update checker',
  'search index', 'table rendering', 'tables export', 'session reconnect', 'reconnect banner', 'picker footer',
]
const QUALIFIERS = ['on mobile', 'after reconnect', 'in split view', 'for remote hosts', 'when offline', 'in dark mode', 'under load', 'for Codex', 'for Claude', 'on first launch', '', '', '', '']
const PROBLEMS = ['jumps', 'flickers', 'is slow', 'loses focus', 'shows stale data', 'crashes', 'drops input', 'renders twice', 'ignores the scope', 'misses results']
const ACTIONS = ['types quickly', 'switches tabs', 'reconnects', 'opens the picker', 'scrolls the list', 'resizes the window', 'changes project', 'starts a session']
const FILLER = [
  'We need to check the {area} before the release.', 'The {area} {problem} when the user {action}.',
  'I looked at the logs and the {area} path is the likely cause.', 'Let me read the {area} store and its callers first.',
  'The test covers the {area} but not the case where it {problem}.', 'Can you fix the {area} and run the focused tests?',
  'Done. The {area} no longer {problem}, and the tests pass.', 'The session and the task both show the {area} state.',
]
const STATUSES: SidebarStatus[] = ['in_progress', 'in_progress', 'todo', 'todo', 'inbox', 'done', 'done', 'done']

function sentence(): string {
  return pick(FILLER)
    .replace('{area}', pick(AREAS))
    .replace('{problem}', pick(PROBLEMS))
    .replace('{action}', pick(ACTIONS))
}

function title(): string {
  return `${pick(VERBS)} ${pick(AREAS)} ${pick(QUALIFIERS)}`.trim()
}

function makeTask(index: number, fields: Partial<Issue> = {}): Issue {
  const updatedAt = NOW - Math.floor(rand() * 180 * DAY)
  return {
    id: `task-${index}`,
    shortId: index + 1,
    title: title(),
    body: Array.from({ length: 3 + Math.floor(rand() * 10) }, sentence).join(' '),
    status: pick(STATUSES),
    priority: null,
    projectKey: CWD,
    providerId: 'local',
    createdAt: updatedAt - DAY,
    updatedAt,
    ...fields,
  } as Issue
}

function makeChild(sessionId: string, label: string, lastActivityAt: number): SidebarSessionChild {
  return {
    sessionId, label, lastActivityAt,
    branchName: null, attention: null, unread: false, serverId: 'local', runStartedAt: 0, reviewGuideStatus: null,
  }
}

const tasks: Issue[] = []
const sessionsByTaskId = new Map<string, SidebarSessionChild[]>()
const transcripts = new Map<string, string[]>()
let sessionCounter = 0

function addSession(task: Issue | null, label: string, lines: string[] = [], lastActivityAt = task?.updatedAt ?? NOW): string {
  const sessionId = `session-${sessionCounter++}`
  const count = 16 + Math.floor(rand() * 30)
  const texts = Array.from({ length: count }, () => Array.from({ length: 1 + Math.floor(rand() * 4) }, sentence).join(' '))
  texts.splice(Math.floor(count / 2), 0, ...lines)
  transcripts.set(sessionId, texts)
  if (task) {
    const children = sessionsByTaskId.get(task.id) ?? []
    children.push(makeChild(sessionId, label, lastActivityAt))
    sessionsByTaskId.set(task.id, children)
  }
  return sessionId
}

for (let index = 0; index < 1200; index++) {
  const task = makeTask(index)
  tasks.push(task)
  const sessionCount = rand() < 0.25 ? 0 : 1 + Math.floor(rand() * 3)
  for (let s = 0; s < sessionCount; s++) {
    addSession(task, s === 0 ? task.title : `${pick(VERBS)} ${pick(AREAS)}`, [], task.updatedAt - s * DAY)
  }
}
for (let index = 0; index < 400; index++) addSession(null, '')
const SCALE = Number(process.argv[process.argv.indexOf('--scale') + 1]) || 1
for (let index = 0; index < (SCALE - 1) * 2200; index++) addSession(null, '')
const sessionNames = new Map<string, { title?: string; branch?: string }>()

let plantedIndex = 5000
function plant(fields: Partial<Issue>): Issue {
  const task = makeTask(plantedIndex++, fields)
  tasks.push(task)
  return task
}

interface Target {
  query: string
  intent: string
  keys: string[]
}
const targets: Target[] = []

{
  const onboarding = plant({ title: 'Onboarding', status: 'todo', updatedAt: NOW - 60 * DAY })
  for (let i = 0; i < 12; i++) plant({ title: `Polish onboarding ${pick(QUALIFIERS) || 'copy'} ${i}`, updatedAt: NOW - i * DAY })
  targets.push({ query: 'onboarding', intent: 'exact short title under newer longer ones', keys: [`task:${onboarding.id}`] })
}
{
  const owner = plant({ title: 'Investigate flaky e2e runs', updatedAt: NOW - 25 * DAY })
  const sessionId = addSession(owner, 'Websocket reconnect loop', [], NOW - 25 * DAY)
  for (let i = 0; i < 14; i++) plant({ title: `Fix websocket ${pick(['sidebar', 'picker', 'insights'])} after reconnect ${i}`, updatedAt: NOW - i * DAY })
  targets.push({ query: 'websocket reconnect', intent: 'session name buried under task titles', keys: [`session:session:${sessionId}`] })
}
{
  const tab = plant({ title: 'Tab strip overflow menu', status: 'in_progress', updatedAt: NOW - 30 * DAY })
  for (let i = 0; i < 10; i++) plant({ title: `Fix table ${pick(['sorting', 'export', 'rendering'])} ${i}`, updatedAt: NOW - i * DAY })
  targets.push({ query: 'tab', intent: 'whole word over prefix matches', keys: [`task:${tab.id}`] })
}
{
  const byId = tasks[41]!
  targets.push({ query: 'T-42', intent: 'task by its id', keys: [`task:${byId.id}`] })
}
{
  const recent = plant({ title: 'Update dependencies', status: 'in_progress', updatedAt: NOW - 2 * DAY })
  plant({ title: 'Update dependencies', status: 'done', updatedAt: NOW - 90 * DAY })
  targets.push({ query: 'update dep', intent: 'same title: current over done', keys: [`task:${recent.id}`] })
}
{
  const sessionId = addSession(null, '', ['We should write the pelican migration plan before touching the schema.'])
  targets.push({ query: 'pelican migration', intent: 'conversation found by its words', keys: [`session:session:${sessionId}`] })
}
{
  const owner = plant({ title: 'Polish usage meters', updatedAt: NOW - 40 * DAY })
  const sessionId = addSession(owner, 'Rate limit banner copy', [], NOW - 40 * DAY)
  targets.push({ query: 'rate lim ban', intent: 'session name typed half-way', keys: [`session:session:${sessionId}`] })
}
{
  const target = plant({ title: 'Diff viewer word wrap', status: 'todo', updatedAt: NOW - 50 * DAY })
  for (let i = 0; i < 8; i++) plant({ title: `Speed up the diff viewer for large files and word ${i}`, updatedAt: NOW - i * DAY })
  targets.push({ query: 'diff viewer word', intent: 'title that starts with the query', keys: [`task:${target.id}`] })
}
{
  const target = plant({ title: 'Investigate startup hang', body: 'Startup stalls while the SQLite WAL checkpoint runs on a large database.', updatedAt: NOW - 70 * DAY })
  targets.push({ query: 'wal checkpoint', intent: 'task found by its body', keys: [`task:${target.id}`] })
}
{
  const target = plant({ title: 'Tray icon blurry on retina', status: 'in_progress', updatedAt: NOW - 20 * DAY })
  const sessionId = addSession(target, 'Tray icon blurry on retina', [], NOW - 20 * DAY)
  for (let i = 0; i < 6; i++) plant({ title: `Fix tray icon ${pick(QUALIFIERS) || 'menu'} ${i}`, updatedAt: NOW - i * DAY })
  targets.push({ query: 'tray icon blurry', intent: 'task and its like-named session', keys: [`task:${target.id}`, `session:session:${sessionId}`] })
}
{
  const sessionId = addSession(null, '', ['The flaky reconnect test fails because the retry timer is shared.'])
  for (let i = 0; i < 20; i++) addSession(null, '', [`The test for the reconnect path is flaky ${i} and the sidebar reconnect is fine.`])
  targets.push({ query: 'flaky reconnect test', intent: 'exact phrase in a conversation', keys: [`session:session:${sessionId}`] })
}
{
  const owner = plant({ title: 'Improve session picker search', status: 'in_progress', updatedAt: NOW - 3 * DAY })
  const sessionId = addSession(owner, 'Picker relevance benchmark', [], NOW - 3 * DAY)
  targets.push({ query: 'picker relevance', intent: 'session title among content hits', keys: [`session:session:${sessionId}`] })
}
{
  const sessionId = addSession(null, '')
  sessionNames.set(sessionId, { title: 'Keyboard cheatsheet overlay' })
  targets.push({ query: 'cheatsheet overlay', intent: 'unclaimed session by its title only', keys: [`session:session:${sessionId}`] })
}
{
  const sessionId = addSession(null, '')
  sessionNames.set(sessionId, { branch: 'fix/ws-jitter-backoff' })
  targets.push({ query: 'jitter backoff', intent: 'session by its branch', keys: [`session:session:${sessionId}`] })
}
{
  const sessionId = addSession(null, '', ['The lighthouse audit failed on the landing page.', 'Then we added a stricter cache header to fix it.'])
  targets.push({ query: 'lighthouse cache header', intent: 'words across two messages of a session', keys: [`session:session:${sessionId}`] })
}

{
  const websocket = targets.find((target) => target.query === 'websocket reconnect')!
  targets.push({ query: 'reconnect websocket', intent: 'held out: a name with its words reversed', keys: websocket.keys })
  const onboarding = targets.find((target) => target.query === 'onboarding')!
  targets.push({ query: 'ONBOARDING', intent: 'held out: a name typed in capitals', keys: onboarding.keys })
  const tab = targets.find((target) => target.query === 'tab')!
  targets.push({ query: 'overflow menu', intent: 'held out: the end of a title', keys: tab.keys })
  const e2e = tasks.find((task) => task.title === 'Investigate flaky e2e runs')!
  targets.push({ query: 'flaky e2e', intent: 'held out: a task among conversations that say "flaky"', keys: [`task:${e2e.id}`] })
}

withTx(() => {
  for (const [sessionId, texts] of transcripts) {
    indexer.persistIndexedSessionStart(sessionId, 'claude-code', CWD, PROJECT, 'claude-opus-5-5', 'high', texts[0] ?? null, sessionNames.get(sessionId)?.branch ?? null)
    const messages: SessionLoadMessage[] = texts.map((content, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content,
      timestamp: NOW - 200 * DAY + index * 60_000,
    }))
    indexer.indexSessionMessages(sessionId, messages)
  }
})
for (const [sessionId, { title }] of sessionNames) if (title) await indexer.setSessionCustomTitle(sessionId, title)
const messageCount = [...transcripts.values()].reduce((sum, texts) => sum + texts.length, 0)

function hostSearch(query: string, projectRoot?: string): SessionSearchResult[] {
  return search.searchSessionIndex(query, { projectRoot, limit: 30 }).results.map((result) => {
    result.session.serverId = 'local'
    return result
  })
}

function buildList(query: string, conversations: readonly SessionSearchResult[]) {
  return buildPickerRows({
    tasks,
    query,
    sessionsFor: (task) => sessionsByTaskId.get(task.id) ?? [],
    conversations,
  })
}



interface Metric {
  name: string
  unit: string
  value: number
}
const metrics: Metric[] = []
const record = (name: string, unit: string, value: number) => metrics.push({ name, unit, value })

const SERVER_QUERIES = ['the', 'session', 'sess', 'websocket reconnect', 'fix sidebar scroll', 'pelican']
for (const query of SERVER_QUERIES) {
  record(`host search "${query}" (${messageCount} messages)`, 'ms', medianMs(() => hostSearch(query)))
}
for (const query of ['the', 'sess', 'websocket reconnect']) {
  record(`host search "${query}" in one project`, 'ms', medianMs(() => hostSearch(query, CWD)))
}
record('host search "sess", names only', 'ms', medianMs(() => search.searchSessionIndex('sess', { namesOnly: true, limit: 30 })))
record('host search "the", second page', 'ms', medianMs(() => search.searchSessionIndex('the', { limit: 30, offset: 30 })))


const TYPED = 'session picker search'
const prefixes = Array.from({ length: TYPED.length }, (_, i) => TYPED.slice(0, i + 1)).filter((prefix) => prefix.trim() === prefix)
const hitsByPrefix = new Map(prefixes.map((prefix) => [prefix, hostSearch(prefix)]))
const perKeystroke = prefixes.map((prefix) => medianMs(() => buildList(prefix, hitsByPrefix.get(prefix)!), 25, 5))
record(`client list build per keystroke, mean (${tasks.length} tasks)`, 'ms', perKeystroke.reduce((a, b) => a + b, 0) / perKeystroke.length)
record(`client list build per keystroke, worst (${tasks.length} tasks)`, 'ms', Math.max(...perKeystroke))
record('client list build, no query', 'ms', medianMs(() => buildList('', [])))



function entryKeys(entry: PickerEntry): string[] {
  if (entry.kind === 'task') return [`task:${entry.task.id}`]
  if (entry.kind === 'session') return [`session:session:${entry.session.sessionId}`]
  return [`session:session:${entry.meta.sessionId}`]
}

const positions = targets.map((target) => {
  const { entries } = buildList(target.query, hostSearch(target.query))
  const at = entries.findIndex((entry) => entryKeys(entry).some((key) => target.keys.includes(key)))
  return { target, position: at < 0 ? null : at + 1, listed: entries.length }
})
const explain = process.argv.includes('--explain') ? process.argv[process.argv.indexOf('--explain') + 1] : undefined
if (explain) {
  const { entries } = buildList(explain, hostSearch(explain))
  for (const entry of entries.slice(0, 8)) {
    const label = entry.kind === 'task' ? `task  ${entry.task.title}` : entry.kind === 'session' ? `sess  ${entry.session.label} (task: ${entry.task.title})` : `conv  ${entry.meta.customTitle ?? entry.meta.firstMessage?.slice(0, 60)}`
    console.log(`${entry.entryIndex + 1}. ${label}`)
  }
}
const reciprocal = positions.map(({ position }) => (position ? 1 / position : 0))
record(`relevance hit@1 (${targets.length} queries)`, 'ratio', positions.filter(({ position }) => position === 1).length / targets.length)
record(`relevance hit@3 (${targets.length} queries)`, 'ratio', positions.filter(({ position }) => position !== null && position <= 3).length / targets.length)
record(`relevance MRR (${targets.length} queries)`, 'ratio', reciprocal.reduce((a, b) => a + b, 0) / targets.length)
for (const { target, position } of positions) {
  record(`position of "${target.query}" — ${target.intent}`, 'rank', position ?? Number.POSITIVE_INFINITY)
}



closeDb()
rmSync(dataDir, { recursive: true, force: true })

const here = new URL('.', import.meta.url).pathname
const argument = (name: string) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined
const baselinePath = argument('--baseline') ?? join(here, SCALE === 1 ? 'picker-search-baseline.json' : `picker-search-baseline-x${SCALE}.json`)
if (process.argv.includes('--record-baseline')) {
  writeFileSync(baselinePath, JSON.stringify(metrics, null, 2))
  console.log('Recorded', baselinePath)
}
const baseline = new Map<string, number>(
  existsSync(baselinePath) ? (JSON.parse(readFileSync(baselinePath, 'utf8')) as Metric[]).map((metric) => [metric.name, metric.value]) : [],
)
const format = (value: number | undefined, unit: string) =>
  value === undefined ? '—' : !Number.isFinite(value) ? 'missing' : unit === 'ms' ? `${value.toFixed(2)} ms` : unit === 'rank' ? `#${value}` : value.toFixed(2)
const rows = metrics.map((metric) => ({
  metric: metric.name,
  before: format(baseline.get(metric.name), metric.unit),
  after: format(metric.value, metric.unit),
}))
console.table(rows)
writeFileSync(argument('--output') ?? join(here, SCALE === 1 ? 'picker-search-results.json' : `picker-search-results-x${SCALE}.json`), JSON.stringify(metrics, null, 2))
