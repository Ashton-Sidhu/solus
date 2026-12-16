import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { normalizePath, type Plugin } from 'vite'

const require = createRequire(import.meta.url)
const LUCIDE_IMPORT = /import\s*\{([^}]*)\}\s*from\s*(["'])@lucide\/svelte\2/g
const DEFAULT_EXPORT = /default as (\w+) \} from '([^']+)'/g

function lucideExports(): Map<string, string> {
  const root = dirname(require.resolve('@lucide/svelte'))
  const context = normalizePath(resolve(root, 'context.js'))
  const exports = new Map([
    ['setLucideProps', `setLucideProps } from ${JSON.stringify(context)}`],
    ['getLucideContext', `getLucideContext } from ${JSON.stringify(context)}`],
  ])
  for (const barrel of ['lucide-svelte.js', 'icons/index.js', 'aliases/aliases.js', 'aliases/prefixed.js', 'aliases/suffixed.js']) {
    const path = resolve(root, barrel)
    for (const [, name, source] of readFileSync(path, 'utf8').matchAll(DEFAULT_EXPORT))
      exports.set(name, `default } from ${JSON.stringify(normalizePath(resolve(dirname(path), source)))}`)
  }
  return exports
}

export function directLucideImports(code: string, exports: Map<string, string>): string {
  return code.replace(LUCIDE_IMPORT, (_statement, specifiers: string) => specifiers
    .split(',')
    .map((specifier) => specifier.trim())
    .filter(Boolean)
    .map((specifier) => {
      const [name, local = name] = specifier.split(/\s+as\s+/)
      const target = exports.get(name)
      if (!target) throw new Error(`@lucide/svelte has no export ${name}`)
      return `import { ${target.replace(' }', ` as ${local} }`)}`
    })
    .join('; '))
}

export function lucideImports(): Plugin {
  let exports = new Map<string, string>()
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
