import { spawn } from 'child_process'
import { existsSync, mkdirSync } from 'fs'
import { join, relative, resolve, sep } from 'path'
import { z } from 'zod'

const repoRoot = resolve(import.meta.dir, '..')
const buildInfoDir = join(repoRoot, '.solus-dev', 'tsbuild')
const LINTABLE = /\.(ts|tsx|js|mjs|cjs|svelte)$/
const MAX_SHOWN = 40
const COMPONENTS = 'packages/workspace-ui/src/components'

interface Diagnostic { file: string; line: number; message: string }
interface StepResult { name: string; ms: number; diagnostics: Diagnostic[]; failure?: string }
interface Step { name: string; run: () => Promise<Omit<StepResult, 'name' | 'ms'>> }

interface Project { name: string; dir: string }

const PROJECTS: Project[] = [
  { name: 'contracts', dir: 'packages/contracts' },
  { name: 'evals', dir: 'evals' },
  { name: 'document-model', dir: 'packages/document-model' },
  { name: 'client-core', dir: 'packages/client-core' },
  { name: 'server', dir: 'packages/server' },
  { name: 'workspace-ui', dir: 'packages/workspace-ui' },
  { name: 'lab', dir: 'packages/lab' },
  { name: 'cli', dir: 'apps/cli' },
  { name: 'client', dir: 'apps/client' },
  { name: 'mobile', dir: 'apps/mobile' },
]

function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}, cwd = repoRoot): Promise<{ code: number; output: string }> {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env, FORCE_COLOR: '0', NO_COLOR: '1' } })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString() })
    child.on('error', (error) => resolveRun({ code: 1, output: error.message }))
    child.on('close', (code, signal) => resolveRun({ code: code ?? 1, output: signal ? `${output}\n${command} stopped by ${signal}` : output }))
  })
}

async function listFiles(paths: string[], ...flags: string[]) {
  const { code, output } = await run('git', ['--literal-pathspecs', 'ls-files', '-z', ...flags, '--', ...paths])
  if (code) throw new Error(output)
  return output.split('\0').filter((file) => file && existsSync(join(repoRoot, file)))
}

async function mergeBase() {
  for (const ref of ['origin/main', 'main']) {
    const { code, output } = await run('git', ['merge-base', 'HEAD', ref])
    if (!code) return output.trim()
  }
  return 'HEAD'
}

// Changed lines, so a check of the branch judges what it wrote and not the debt in the files it touched.
async function changedLines(paths: string[]): Promise<Map<string, Set<number> | null>> {
  const base = await mergeBase()
  const lines = new Map<string, Set<number> | null>()
  const { code, output } = await run('git', ['--literal-pathspecs', '-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--diff-filter=ACMR', base, '--', ...paths])
  if (code) throw new Error(output)
  let file: string | null = null
  for (const line of output.split('\n')) {
    if (line.startsWith('diff --git ')) file = null
    const header = /^\+\+\+ b\/(.+?)\t?$/.exec(line)
    if (!file && header) {
      file = header[1]
      lines.set(file, new Set())
      continue
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (!hunk || !file) continue
    const start = Number(hunk[1])
    const count = hunk[2] === undefined ? 1 : Math.max(Number(hunk[2]), 1)
    for (let n = start; n < start + count; n++) lines.get(file)?.add(n)
  }
  for (const untracked of await listFiles(paths, '--others', '--exclude-standard')) lines.set(untracked, null)
  for (const changed of lines.keys()) if (!existsSync(join(repoRoot, changed))) lines.delete(changed)
  return lines
}

function configFor(file: string) {
  if (file.startsWith('apps/site/')) return 'apps/site/tsconfig.json'
  if (/^(packages\/workspace-ui|apps\/client|apps\/desktop\/src\/renderer)\//.test(file) || file.endsWith('.svelte')) return 'tsconfig.svelte.json'
  const project = PROJECTS.find(({ dir }) => file.startsWith(dir + '/'))
  return project ? `${project.dir}/tsconfig.json` : 'tsconfig.json'
}

function scopedTypes(scope: string[]): Step[] {
  const files = scope.filter((file) => /\.(?:[cm]?ts|tsx|svelte)$/.test(file))
  return Array.from(Map.groupBy(files, configFor), ([config, inputs]) => ({
    name: `types:${config} (${inputs.length} ${inputs.length === 1 ? 'file' : 'files'})`,
    async run() {
      const { checkWithService } = await import('./check-service')
      return { diagnostics: await checkWithService(config, inputs) }
    },
  }))
}

function parseLines(output: string, pattern: RegExp, base = ''): Diagnostic[] {
  return output.split('\n').flatMap((line) => {
    const match = pattern.exec(line)
    if (!match?.groups) return []
    const { file, line: lineNumber, message } = match.groups
    return [{ file: base ? join(base, file) : file, line: Number(lineNumber), message: message.trim() }]
  })
}

function lintStep(scope: string[] | null): Step {
  return {
    name: 'lint',
    async run() {
      const targets = scope ? scope.filter((file) => LINTABLE.test(file)) : ['apps', 'packages', 'scripts', 'evals']
      if (targets.length === 0) return { diagnostics: [] }
      const { code, output } = await run('node_modules/.bin/oxlint', ['--format', 'unix', '--', ...targets])
      const diagnostics = parseLines(output, /^(?<file>[^:\s][^:]*):(?<line>\d+):\d+: (?<message>.*)$/)
      return { diagnostics, failure: code !== 0 && diagnostics.length === 0 ? output.slice(-800) : undefined }
    },
  }
}

function scriptStep(name: string, script: string, files: string[], pathBase = ''): Step {
  return {
    name,
    async run() {
      const { code, output } = await run('bun', [script, ...files])
      const diagnostics = parseLines(output, /^\s*(?<file>.+?):(?<line>\d+) — (?<message>.*)$/)
        .map((diagnostic) => existsSync(join(repoRoot, diagnostic.file)) || !pathBase ? diagnostic : { ...diagnostic, file: join(pathBase, diagnostic.file) })
      return { diagnostics, failure: code !== 0 && diagnostics.length === 0 ? output.slice(-800) : undefined }
    },
  }
}

function typesStep(project: Project): Step {
  return {
    name: `types:${project.name}`,
    async run() {
      mkdirSync(buildInfoDir, { recursive: true })
      const { code, output } = await run(join(repoRoot, 'node_modules/.bin/tsc'), [
        '--noEmit', '--pretty', 'false', '-p', join(project.dir, 'tsconfig.json'),
        '--incremental', '--tsBuildInfoFile', join(buildInfoDir, `${project.name}.tsbuildinfo`),
      ])
      const diagnostics = parseLines(output, /^(?<file>[^(\s][^(]*)\((?<line>\d+),\d+\): error (?<message>TS\d+: .*)$/)
        .map((diagnostic) => ({ ...diagnostic, file: relative(repoRoot, resolve(repoRoot, diagnostic.file)) }))
      return { diagnostics, failure: code !== 0 && diagnostics.length === 0 ? output.slice(-800) : undefined }
    },
  }
}

function svelteStep(name: string, args: string[], cwd = repoRoot, prepare?: string[]): Step {
  return {
    name,
    async run() {
      if (prepare) await run(prepare[0], prepare.slice(1), {}, cwd)
      const { code, output } = await run(join(repoRoot, 'node_modules/.bin/svelte-check'), [...args, '--output', 'machine', '--threshold', 'error', '--incremental'], {}, cwd)
      const diagnostics = parseLines(output, /^\d+ ERROR "(?<file>[^"]+)" (?<line>\d+):\d+ "(?<message>.*)"$/, relative(repoRoot, cwd))
      return { diagnostics, failure: code !== 0 && diagnostics.length === 0 ? output.slice(-800) : undefined }
    },
  }
}

function commandStep(name: string, command: string, args: string[], env: NodeJS.ProcessEnv = {}): Step {
  return {
    name,
    async run() {
      const { code, output } = await run(command, args, env)
      return { diagnostics: [], failure: code !== 0 ? output.trim().split('\n').slice(-15).join('\n') : undefined }
    },
  }
}

const knipReportSchema = z.object({
  issues: z.array(z.object({ file: z.string() }).catchall(z.unknown())),
})
const knipItemSchema = z.object({ name: z.string(), line: z.number().optional() })

function knipStep(): Step {
  return {
    name: 'knip',
    async run() {
      const { output } = await run('node_modules/.bin/knip', ['--no-progress', '--reporter', 'json'])
      const parsed = knipReportSchema.safeParse(JSON.parse(output.slice(output.indexOf('{'))))
      if (!parsed.success) return { diagnostics: [], failure: output.slice(-800) }
      const diagnostics = parsed.data.issues.flatMap((issue) => Object.entries(issue).flatMap(([kind, value]) => {
        if (kind === 'file' || !Array.isArray(value)) return []
        return value.flatMap((item) => {
          const parsedItem = knipItemSchema.safeParse(item)
          return parsedItem.success ? [{ file: issue.file, line: parsedItem.data.line ?? 1, message: `${kind}: ${parsedItem.data.name}` }] : []
        })
      }))
      return { diagnostics }
    },
  }
}

async function nearbyTestsStep(scope: string[]): Promise<Step | null> {
  const candidates = scope.filter((file) => /\.tsx?$/.test(file)).flatMap((file) => {
    const stem = file.replace(/(\.test)?\.tsx?$/, '')
    return [stem + '.test.ts', stem + '.test.tsx']
  })
  if (!candidates.length) return null
  const nearby = await listFiles(candidates)
  if (nearby.length === 0) return null
  return commandStep(`tests (${nearby.length})`, 'bun', ['test', ...nearby.map((test) => `./${test}`)])
}

async function runSteps(steps: Step[]): Promise<StepResult[]> {
  const results: StepResult[] = []
  for (const step of steps) {
    const started = Date.now()
    const result = await step.run().catch((error) => ({ diagnostics: [], failure: String(error) }))
    results.push({ name: step.name, ms: Date.now() - started, ...result })
    report(results[results.length - 1])
  }
  return results
}

let scopeLines: Map<string, Set<number> | null> | null = null
function inScope(diagnostic: Diagnostic): boolean {
  if (!scopeLines) return true
  if (!scopeLines.has(diagnostic.file)) return false
  return scopeLines.get(diagnostic.file)?.has(diagnostic.line) ?? true
}

function report(result: StepResult): void {
  const mine = result.diagnostics.filter(inScope)
  const elsewhere = result.diagnostics.length - mine.length
  const failed = mine.length > 0 || result.failure !== undefined
  const note = [mine.length ? `${mine.length} in scope` : '', elsewhere ? `${elsewhere} existing elsewhere` : ''].filter(Boolean).join(', ')
  console.log(`${failed ? '✗' : '✓'} ${result.name} (${(result.ms / 1000).toFixed(1)}s)${note ? ` — ${note}` : ''}`)
  for (const diagnostic of mine.slice(0, MAX_SHOWN)) console.log(`    ${diagnostic.file}:${diagnostic.line} ${diagnostic.message}`)
  if (mine.length > MAX_SHOWN) console.log(`    … ${mine.length - MAX_SHOWN} more`)
  if (result.failure) console.log(result.failure.replace(/^/gm, '    '))
}

function parseArgs(args: string[]) {
  const changed = args.includes('--changed')
  const all = args.includes('--all')
  const paths = args.filter((arg) => !arg.startsWith('--')).map((path) => relative(repoRoot, resolve(path)).split(sep).join('/'))
  if (args.some((arg) => arg.startsWith('--') && !['--all', '--changed', '--'].includes(arg))
    || (all ? changed || paths.length : !changed && !paths.length) || paths.includes('')) {
    throw new Error('Usage: bun run check <paths> | bun run check:changed [paths] | bun run check --all')
  }
  return { changed, all, paths }
}

async function stepsFor(scope: string[] | null, changed: boolean) {
  const steps: Step[] = []
  if (!scope || scope.some((file) => LINTABLE.test(file))) steps.push(lintStep(scope))
  const components = scope?.filter((file) => file.startsWith(COMPONENTS + '/') && !file.endsWith('.test.ts') && /\.(svelte|css|ts)$/.test(file))
  if (!components || components.length) steps.push(scriptStep('layout', 'scripts/check-layout-discipline.ts', components ?? []))
  const surfaces = components?.filter((file) => !file.endsWith('.css'))
  if (!surfaces || surfaces.length) steps.push(scriptStep('surfaces', 'scripts/check-surface-boundary.ts', surfaces ?? [], COMPONENTS))
  if (scope) {
    steps.push(...scopedTypes(scope))
    const tests = changed && await nearbyTestsStep(scope)
    if (tests) steps.push(tests)
  } else {
    steps.push(...PROJECTS.map(typesStep))
    steps.push(svelteStep('svelte', ['--tsconfig', './tsconfig.svelte.json', '--config', './svelte.config.js']))
    steps.push(svelteStep('site', ['--tsconfig', './tsconfig.json'], join(repoRoot, 'apps/site'), ['node_modules/.bin/svelte-kit', 'sync']))
    steps.push(commandStep('api', 'bun', ['scripts/generate-solus-api.ts', '--check']))
    steps.push(commandStep('sdk', 'node_modules/.bin/kubb', ['generate', '--config', 'packages/client-core/kubb.config.ts', '--no-lockfile', '--check'], { KUBB_DISABLE_TELEMETRY: '1' }))
    steps.push(knipStep())
  }

  return steps
}

async function main(): Promise<void> {
  const { changed, all, paths } = parseArgs(process.argv.slice(2))
  scopeLines = changed
    ? await changedLines(paths)
    : all ? null : new Map((await listFiles(paths, '--cached', '--others', '--exclude-standard')).map((file) => [file, null]))
  const scope = scopeLines ? [...scopeLines.keys()] : null
  if (scope && scope.length === 0) {
    console.log(changed ? 'No changes against main.' : `No files under ${paths.join(', ')}.`)
    return
  }
  console.log(scope ? `Checking ${scope.length} file(s)${changed ? ' changed against main' : ''}.` : 'Checking the whole workspace.')

  const steps = await stepsFor(scope, changed)
  if (!steps.length) {
    console.log('No checks apply to these files.')
    return
  }
  const started = Date.now()
  const results = await runSteps(steps)
  const failed = results.filter((result) => result.failure !== undefined || result.diagnostics.some(inScope))
  const elsewhere = results.reduce((count, result) => count + result.diagnostics.filter((diagnostic) => !inScope(diagnostic)).length, 0)
  console.log(`\n${failed.length ? `✗ ${failed.length} of ${results.length} checks failed` : `✓ ${results.length} checks passed`} in ${((Date.now() - started) / 1000).toFixed(1)}s.${elsewhere ? ` ${elsewhere} existing problem(s) outside the scope are not yours to fix here.` : ''}`)
  process.exit(failed.length ? 1 : 0)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
