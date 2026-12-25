import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping'
import { compile } from 'svelte/compiler'
import { svelte2tsx } from 'svelte2tsx'
import ts from 'typescript'
import { z } from 'zod'
import { directLucideImports, lucideExports } from './vite-lucide-imports'

interface Diagnostic { file: string; line: number; message: string }

function message(diagnostic: ts.Diagnostic) {
  return `TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`
}

function compilerOptions(config: string, roots: string[]) {
  const parsed = ts.getParsedCommandLineOfConfigFile(resolve(config), { noEmit: true }, {
    ...ts.sys,
    // Keep the project's compiler settings without expanding its include globs.
    readDirectory: () => roots,
    onUnRecoverableConfigFileDiagnostic(error) { throw new Error(message(error)) },
  })
  if (!parsed || parsed.errors.length) throw new Error(parsed?.errors.map(message).join('\n') || config)
  return parsed.options
}

function ambientFiles(config: string) {
  switch (config) {
    case 'tsconfig.svelte.json':
      return ['apps/client/src/vite-env.d.ts', 'apps/desktop/src/renderer/env.d.ts', 'apps/desktop/src/renderer/assets.d.ts', 'apps/desktop/src/renderer/css.d.ts']
    case 'apps/site/tsconfig.json':
      return ['apps/site/src/app.d.ts', 'apps/site/.svelte-kit/ambient.d.ts', 'apps/site/.svelte-kit/non-ambient.d.ts']
    case 'apps/mobile/tsconfig.json':
      return ['apps/mobile/assets.d.ts', 'apps/mobile/uniwind-types.d.ts']
    default:
      return []
  }
}

const icons = lucideExports()

function physicalFile(file: string) {
  // Imports of Foo.svelte probe Foo.svelte.ts. Prefer real rune modules and packaged declarations.
  if (file.endsWith('.svelte.ts') && !file.includes('/node_modules/') && !ts.sys.fileExists(file)) return file.slice(0, -3)
  return file
}

function snapshot(file: string, path: string, source: string) {
  const text = file.includes('/node_modules/') ? source : directLucideImports(source, icons)
  if (file === path) return { script: ts.ScriptSnapshot.fromString(text), map: undefined }
  const { code, map } = svelte2tsx(text, { filename: path, isTsFile: true, mode: 'ts', emitOnTemplateError: true })
  return { script: ts.ScriptSnapshot.fromString(code), map: new TraceMap({ ...map, version: 3 }) }
}

// Keep only the current request's graph. Re-read the inputs so edits from other agents,
// including new or removed dependencies, are visible without a workspace watcher.
function createChecker() {
  let roots: string[] = []
  let options: ts.CompilerOptions = {}
  const snapshots = new Map<string, ReturnType<typeof snapshot> & { version: string }>()
  const seen = new Set<string>()
  function load(file: string) {
    const cached = snapshots.get(file)
    if (seen.has(file)) return cached
    seen.add(file)
    const path = physicalFile(file)
    const source = ts.sys.readFile(path)
    if (source === undefined) {
      snapshots.delete(file)
      return
    }
    const version = Bun.hash(source).toString()
    if (cached?.version === version) return cached
    const entry = { ...snapshot(file, path, source), version }
    snapshots.set(file, entry)
    return entry
  }
  const host = {
    ...ts.sys,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    getCompilationSettings: () => options,
    getScriptFileNames: () => roots,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    fileExists: (file: string) => ts.sys.fileExists(physicalFile(file)),
    getScriptVersion: (file: string) => load(file)?.version ?? '',
    getScriptSnapshot: (file: string) => load(file)?.script,
    // Re-resolve local imports, including ones that did not exist on the previous run.
    hasInvalidatedResolutions: (file: string) => !file.includes('/node_modules/'),
  }
  const service = ts.createLanguageService(host)
  return (config: string, files: string[]) => {
    seen.clear()
    roots = files
    options = compilerOptions(config, roots)
    const program = service.getProgram()
    if (!program) throw new Error(`Could not load ${config}`)
    for (const file of snapshots.keys()) if (!program.getSourceFile(file)) snapshots.delete(file)
    return { program, snapshots }
  }
}

const getProgram = createChecker()

const compileError = z.object({ start: z.object({ line: z.number() }), message: z.string() })

export function checkFiles(config: string, files: string[]) {
  const diagnostics: Diagnostic[] = []
  const inputs = new Map<string, string>()
  for (const file of files) {
    const filename = resolve(file)
    if (file.endsWith('.svelte')) {
      try {
        compile(readFileSync(filename, 'utf8'), { filename, generate: false, runes: true })
      } catch (error) {
        const result = compileError.safeParse(error)
        if (!result.success) throw error
        diagnostics.push({ file, line: result.data.start.line, message: result.data.message })
        continue
      }
      inputs.set(file, filename + '.ts')
    } else {
      inputs.set(file, filename)
    }
  }
  if (!inputs.size) return diagnostics

  const roots = [...inputs.values(), ...ambientFiles(config).filter(existsSync).map((file) => resolve(file))]
  if (files.some((file) => file.startsWith('scripts/'))) roots.push(require.resolve('bun-types/index.d.ts'))
  if (config === 'tsconfig.svelte.json' || config === 'apps/site/tsconfig.json') {
    roots.push(require.resolve('svelte2tsx/svelte-shims-v4.d.ts'), resolve(require.resolve('svelte/package.json'), '../svelte-html.d.ts'))
  }
  const { program, snapshots } = getProgram(config, roots)
  // Passing no source file here would diagnose the entire transitive import graph.
  for (const [file, filename] of inputs) {
    const source = program.getSourceFile(filename)
    if (!source) throw new Error(`Could not load ${file}`)
    const map = snapshots.get(filename)?.map
    for (const diagnostic of [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]) {
      const { line, character } = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0)
      const original = map && originalPositionFor(map, { line: line + 1, column: character })
      diagnostics.push({ file, line: original?.line ?? line + 1, message: message(diagnostic) })
    }
  }
  return diagnostics
}
