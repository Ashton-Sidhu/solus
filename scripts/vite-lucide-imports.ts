import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve, sep } from 'node:path'
import type { Plugin } from 'vite'

const require = createRequire(import.meta.url)
const LUCIDE_IMPORT = /import\s*(type\s+)?\{([^}]*)\}\s*from\s*(["'])@lucide\/svelte\3/g
const DEFAULT_EXPORT = /default as (\w+) \} from '([^']+)'/g

export function lucideExports() {
  const root = dirname(require.resolve('@lucide/svelte'))
  const exports = new Map<string, { name: string; path: string }>()
  for (const name of ['setLucideProps', 'getLucideContext']) {
    exports.set(name, { name, path: resolve(root, 'context.js') })
  }
  exports.set('LucideProps', { name: 'LucideProps', path: resolve(root, 'types.js') })
  for (const barrel of ['lucide-svelte.js', 'icons/index.js', 'aliases/aliases.js', 'aliases/prefixed.js', 'aliases/suffixed.js']) {
    const path = resolve(root, barrel)
    for (const [, name, source] of readFileSync(path, 'utf8').matchAll(DEFAULT_EXPORT)) {
      exports.set(name, { name: 'default', path: resolve(dirname(path), source) })
    }
  }
  return exports
}

export function directLucideImports(code: string, exports: ReturnType<typeof lucideExports>): string {
  if (!code.includes('@lucide/svelte')) return code
  return code.replace(LUCIDE_IMPORT, (statement, typeOnly: string | undefined, specifiers: string) => {
    const imports: string[] = []
    for (const specifier of specifiers.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [name, local = name] = specifier.replace(/^type\s+/, '').split(/\s+as\s+/)
      const target = exports.get(name)
      if (!target) return statement
      const keyword = typeOnly || specifier.startsWith('type ') ? 'import type' : 'import'
      imports.push(`${keyword} { ${target.name} as ${local} } from ${JSON.stringify(target.path.split(sep).join('/'))}`)
    }
    // Keep line numbers stable for changed-line checks and Svelte source maps.
    return imports.join('; ') + '\n'.repeat(statement.split('\n').length - 1)
  })
}

export function lucideImports(): Plugin {
  let exports: ReturnType<typeof lucideExports>
  return {
    name: 'solus-lucide-imports',
    apply: 'build',
    buildStart() {
      exports = lucideExports()
    },
    transform(code) {
      if (!code.includes('@lucide/svelte')) return null
      return { code: directLucideImports(code, exports), map: null }
    },
  }
}
