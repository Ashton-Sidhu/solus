import { plugin } from 'bun'
import { describe, expect, mock, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { compile, compileModule } from 'svelte/compiler'
import { render } from 'svelte/server'

// The Insights page reads this machine or an organization with the same list.
// What changes with the scope is what the list offers: an organization adds the
// Member filter and column. Every pill on the list is the one shared pill, a row
// says its status with the session sidebar's marks instead of a tint, and a
// running turn reads "Running" with empty cells.

const transpiler = new Bun.Transpiler({ loader: 'ts' })
const workspaceUi = new URL('../../packages/workspace-ui/src/', import.meta.url).pathname

function withResolvedAliases(code: string): string {
  return code.replaceAll(/(["'])@solus\/workspace-ui\/([^"']+)\1/g, (_, quote: string, rest: string) => {
    const base = workspaceUi + rest.replace(/\.js$/, '')
    const file = [`${base}.ts`, `${base}/index.ts`, base].find((candidate) => existsSync(candidate)) ?? base
    return quote + file + quote
  })
}

plugin({
  name: 'svelte-server',
  setup(build) {
    build.onLoad({ filter: /\.svelte$/ }, ({ path }) => ({
      contents: withResolvedAliases(compile(readFileSync(path, 'utf8'), { filename: path, generate: 'server' }).js.code),
      loader: 'js',
    }))
    // A plain module of the package can name another through the package alias too.
    build.onLoad({ filter: /packages\/workspace-ui\/src\/.*(?<!\.svelte)\.ts$/ }, ({ path }) => ({
      contents: withResolvedAliases(readFileSync(path, 'utf8')),
      loader: 'ts',
    }))
    build.onLoad({ filter: /\.svelte\.(ts|js)$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8')
      const code = path.endsWith('.ts') ? transpiler.transformSync(source) : source
      return { contents: withResolvedAliases(compileModule(code, { filename: path, generate: 'server' }).js.code), loader: 'js' }
    })
  },
})

// The toast service draws with svelte-sonner, which a server render does not need.
const quiet = () => undefined
mock.module(`${workspaceUi}lib/toasts.ts`, () => ({
  toasts: { success: quiet, error: quiet, info: quiet },
  copyText: async () => true,
  isLongToastMessage: () => false,
}))

// Keyboard scopes need the workspace's keybinding context, which a lone render has not.
mock.module(`${workspaceUi}lib/keybindings/use-keybinding.svelte.ts`, () => ({ useScope: quiet, useKeybinding: quiet }))

// A client module may read `window.solus` once another suite has given it a window,
// so a list renders with a window that has no native bridge; the query bar, like a
// server render, with none. The window before is kept.
const globals = globalThis as unknown as { window?: unknown }
function withWindow<T>(window: unknown, read: () => T): T {
  const previous = globals.window
  globals.window = window
  try {
    return read()
  } finally {
    globals.window = previous
  }
}

const insights = `${workspaceUi}components/insights/`
const { default: TurnList } = await import(`${insights}TurnList.svelte`)
const { default: InsightsScopeMenu } = await import(`${insights}InsightsScopeMenu.svelte`)
const { turnStatusMark } = await import(`${insights}lib/turn-status.ts`)
const { getAttentionMark } = await import(`${workspaceUi}lib/sessionUtils.ts`)

const NOW = Date.UTC(2026, 11, 1, 15, 0)

function row(traceId: string, change: Record<string, unknown> = {}) {
  return {
    traceId, sessionId: null, startedAt: NOW, durationMs: 1_000, status: 'ok', model: null, provider: null, origin: null,
    promptSource: null, prompt: `Prompt ${traceId}`, taskTitle: null, costUsd: 0.5, inputTokens: 10, outputTokens: 10,
    toolCallCount: null, hostId: 'h1', hostname: 'studio', userEmail: 'ada@example.test', ...change,
  }
}

const ROWS = [
  row('finished'),
  row('failed', { status: 'error' }),
  row('stopped', { status: 'interrupted' }),
  row('running', { status: 'unknown', durationMs: null, costUsd: null, inputTokens: null, outputTokens: null }),
  row('slow', { durationMs: 90_000 }),
]

function list(scope: 'machine' | 'organization'): string {
  const organization = scope === 'organization'
  return withWindow({ solus: undefined }, () => render(TurnList, {
    props: {
      rows: ROWS,
      sort: { key: 'startedAt', dir: 'desc' },
      onSortChange: () => {},
      statusFilter: null,
      onStatusFilterChange: () => {},
      grouped: false,
      onGroupedChange: () => {},
      selectedTraceId: null,
      onOpenTurn: () => {},
      emptyHint: 'Nothing',
      totalRows: ROWS.length,
      pageIndex: 0,
      pageSize: 25,
      onPageChange: () => {},
      onPageSizeChange: () => {},
      fullP95DurationMs: 60_000,
      hostLabel: (turn: { hostname: string | null }) => turn.hostname ?? '—',
      hostChoices: [
        { value: 'all', hostId: undefined, label: 'All hosts', count: null },
        { value: 'host:h1', hostId: 'h1', label: 'studio', count: 5 },
      ],
      hostFilter: undefined,
      onHostFilterChange: () => {},
      showUser: organization,
      userChoices: organization ? [{ id: 'u1', label: 'Ada', count: 5 }] : [],
      userFilter: null,
      onUserFilterChange: organization ? () => {} : undefined,
    },
  }).body)
}

describe('the scope of the turn list', () => {
  test('this machine filters by host and status; an organization also by member, with a Member column', () => {
    const machine = list('machine')
    expect(machine).toContain('aria-label="Filter by host"')
    expect(machine).toContain('Filter by status')
    expect(machine).not.toContain('aria-label="Filter by member"')
    expect(machine).not.toContain('data-column-id="user"')

    const organization = list('organization')
    expect(organization).toContain('aria-label="Filter by host"')
    expect(organization).toContain('aria-label="Filter by member"')
    // The Member column is on by default, as a column of every row.
    expect(organization).toContain('data-column-id="user"')
    expect(organization).toContain('data-column-label="Member"')
  })

  test('every pill on the list is the shared pill', () => {
    const body = list('organization')
    // Group by session, member, host, status, and Columns.
    expect(body.match(/data-insights-pill/g)?.length).toBe(5)
    // The pill's look is written once, in the pill.
    const pillLook = '0_2px_10px_color-mix(in_oklch,var(--foreground)_7%,transparent)'
    for (const file of ['TurnList.svelte', 'InsightsScopeMenu.svelte', 'data-table/DataTableColumnsMenu.svelte']) {
      expect(readFileSync(`${insights}${file}`, 'utf8')).not.toContain(pillLook)
    }
    expect(readFileSync(`${insights}InsightsPill.svelte`, 'utf8')).toContain(pillLook)
  })
})

describe('a row says its status with a mark, not a tint', () => {
  test('running moves as a working session; failed wears the error mark; interrupted its own; finished none', () => {
    expect(turnStatusMark(ROWS[3])).toEqual({ visual: getAttentionMark('running'), label: 'Running' })
    expect(turnStatusMark(ROWS[1])).toEqual({ visual: getAttentionMark('error'), label: 'Failed' })
    expect(turnStatusMark(ROWS[2])).toMatchObject({ visual: { kind: 'glyph', color: 'var(--warning)' }, label: 'Interrupted' })
    expect(turnStatusMark(ROWS[0])).toBeNull()
    expect(getAttentionMark('running')?.kind).toBe('dot')
  })

  test('the rows carry the marks with their names, and no background', () => {
    const body = list('machine')
    for (const label of ['Running', 'Failed', 'Interrupted']) {
      expect(body).toContain(`data-turn-status="${label}"`)
      expect(body).toContain(`title="${label}"`)
    }
    expect(body.match(/data-turn-status=/g)?.length).toBe(3)
    expect(body).not.toMatch(/data-trace-row="[^"]*"[^>]*style="background/)
    expect(body).not.toContain('color-mix(in oklch, var(--failure) 7%')
  })

  test('a running turn reads Running; a slow one says why it is amber', () => {
    const body = list('machine')
    expect(body).toMatch(/text-muted-foreground"[^>]*>Running</)
    expect(body).toContain('title="Slower than 95% of turns in this range"')
    expect(body.match(/Slower than 95%/g)?.length).toBe(1)
  })
})

describe('the scope in the crumb', () => {
  const props = { currentOrganizationId: null, machineName: 'Studio', onMachine: () => {}, onOrganization: () => {} }

  test('signed out, it names this machine and offers nothing to switch to', () => {
    const body = render(InsightsScopeMenu, { props: { ...props, organizations: [] } }).body
    expect(body).toContain('Studio')
    expect(body).not.toContain('data-insights-pill')
  })

  test('signed in, it is a pill that names the scope on screen', () => {
    const organizations = [{ organizationId: 'acme', name: 'Acme' }]
    expect(render(InsightsScopeMenu, { props: { ...props, organizations } }).body).toContain('aria-label="Insights scope: Studio"')
    const body = render(InsightsScopeMenu, { props: { ...props, organizations, currentOrganizationId: 'acme' } }).body
    expect(body).toContain('data-insights-pill')
    expect(body).toContain('aria-label="Insights scope: Acme"')
  })
})

describe('the query bar in an organization scope', () => {
  test('keeps the range and the questions Solus Cloud answers, and nothing that reads this machine', async () => {
    const { default: QueryConsole } = await import(`${insights}QueryConsole.svelte`)
    const { ORGANIZATION_QUESTIONS } = await import(`${insights}lib/organization-insights.ts`)
    const noop = () => {}
    const base = {
      form: 'nl', onFormChange: noop, question: '', onQuestionChange: noop, sqlText: '', onSqlChange: noop, onRun: noop,
      running: false, range: { kind: 'relative', ms: 86_400_000 }, onRangeChange: noop, resultNote: '', schemaRevision: 0,
      schemaOpen: false, onOpenSchema: noop, sources: {}, savedQueries: [], history: [], presets: [], onPreset: noop,
      onSaved: noop, onDeleteSaved: noop, onSaveCurrent: noop, onHistory: noop,
    }
    // The machine's controls the organization bar must not show, as the console names them.
    const source = readFileSync(`${insights}QueryConsole.svelte`, 'utf8')

    const body = withWindow(undefined, () => render(QueryConsole, { props: { ...base, organizationQuestions: ORGANIZATION_QUESTIONS } }).body)
    expect(body).toContain('Slowest turns')
    expect(body).toContain('Last 24 hours')
    for (const machineOnly of ['aria-label="Query language"', 'Save this query', 'aria-label="Query history"', 'aria-label="Schema"', 'aria-label="Run the query"']) {
      expect(source).toContain(machineOnly)
      expect(body).not.toContain(machineOnly)
    }
  })
})
