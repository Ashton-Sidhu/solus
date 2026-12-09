import {
  getOrCreateWorkerPoolSingleton,
  type WorkerInitializationRenderOptions,
  type WorkerPoolManager,
  type WorkerPoolOptions,
  type WorkerStats,
} from '@pierre/diffs/worker'
import { canUseWASM, registerCustomLanguage, resolveLanguage } from '@pierre/diffs'


const HAS_WASM = canUseWASM()

registerCustomLanguage('cuda', async () => {
  const { data } = await resolveLanguage('cpp')
  const cudaGrammars = data
    .filter((grammar) => grammar.name === 'cpp')
    .map((grammar) => ({ ...grammar, name: 'cuda', scopeName: 'source.cuda', aliases: [] }))
  return { default: [...data, ...cudaGrammars] }
}, ['cu', 'cuh', 'CU', 'CUH'])


const POOL_OPTIONS: WorkerPoolOptions = {
  poolSize: Math.min(Math.max(1, (navigator.hardwareConcurrency ?? 1) - 1), 3),
  totalASTLRUCacheSize: 100,
  workerFactory: () => new Worker(
    new URL('@pierre/diffs/worker/worker.js', import.meta.url),
    { type: 'module' },
  ),
}



type SolusDiffThemeName = 'github-dark-default' | 'github-light-default'

export function getDiffThemeName(isDark: boolean): SolusDiffThemeName {
  return isDark ? 'github-dark-default' : 'github-light-default'
}



const TOKEN_HIGHLIGHT_KEY = 'solus-diff-token-highlight'

function storedTokenHighlight(): boolean {
  return localStorage.getItem(TOKEN_HIGHLIGHT_KEY) !== 'off'
}

function lineDiffTypeFor(tokenHighlight: boolean): 'word-alt' | 'none' {
  return tokenHighlight ? 'word-alt' : 'none'
}





const HIGHLIGHTER_OPTIONS: WorkerInitializationRenderOptions = {
  theme: getDiffThemeName(true),
  lineDiffType: lineDiffTypeFor(storedTokenHighlight()),
  preferredHighlighter: HAS_WASM ? 'highlights' : 'shiki-js',
}

export function getDiffWorkerPool(): WorkerPoolManager | undefined {
  return getOrCreateWorkerPoolSingleton({
    poolOptions: POOL_OPTIONS,
    highlighterOptions: HIGHLIGHTER_OPTIONS,
  })
}

export function isDiffWorkerPoolReady(): boolean {
  const pool = getDiffWorkerPool()
  return pool == null || pool.isInitialized() || !pool.isWorkingPool()
}

export async function setDiffWorkerPoolTheme(isDark: boolean): Promise<void> {
  await getDiffWorkerPool()?.setRenderOptions({ theme: getDiffThemeName(isDark) })
}



export async function setDiffWorkerPoolLineDiffType(tokenHighlight: boolean): Promise<void> {
  await getDiffWorkerPool()?.setRenderOptions({ lineDiffType: lineDiffTypeFor(tokenHighlight) })
}

export function onDiffWorkerPoolReady(callback: (pool: WorkerPoolManager) => void): () => void {
  const pool = getDiffWorkerPool()
  if (!pool) return () => {}

  let fired = false
  const maybeFire = (stats?: WorkerStats) => {
    if (fired) return
    const ready = stats
      ? stats.managerState === 'initialized' || stats.workersFailed
      : pool.isInitialized() || !pool.isWorkingPool()
    if (!ready) return
    fired = true
    callback(pool)
  }

  const unsubscribe = pool.subscribeToStatChanges(maybeFire)
  maybeFire()
  return unsubscribe
}
