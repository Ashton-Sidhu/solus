import type { Plugin, Rolldown } from 'vite'

const WORKSPACE_PRELOADS_START = '<!--solus:workspace-preloads-->'
const WORKSPACE_PRELOADS_END = '<!--/solus:workspace-preloads-->'

let builtModuleIds: string[] = []

export function workspaceStartupPreloads(roots: string[]): Plugin {
  let base = '/'
  return {
    name: 'solus-workspace-startup-preloads',
    apply: 'build',
    // A chunk group sees one module at a time, so the full list is kept from here.
    buildEnd() {
      builtModuleIds = [...this.getModuleIds()]
    },
    configResolved(config) {
      base = config.base
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        if (!bundle) return html
        const chunks = Object.values(bundle).flatMap((output) => (output.type === 'chunk' ? [output] : []))
        const scripts = new Set<string>()
        const styles = new Set<string>()
        const visit = (fileName: string) => {
          if (scripts.has(fileName)) return
          scripts.add(fileName)
          const chunk = bundle[fileName]
          if (chunk?.type !== 'chunk') return
          for (const css of chunk.viteMetadata?.importedCss ?? []) styles.add(css)
          for (const imported of chunk.imports) visit(imported)
        }
        for (const root of roots) {
          // The bundler can put the module in `workspace` and leave its entry as a chunk that only re-exports it.
          const matches = chunks.filter((each) => each.facadeModuleId?.endsWith(root) || each.moduleIds.some((id) => id.endsWith(root)))
          if (matches.length === 0) throw new Error(`The startup module ${root} is missing from the build`)
          for (const chunk of matches) visit(chunk.fileName)
        }
        const isUnlisted = (fileName: string) => !html.includes(`"${base}${fileName}"`)
        const links = [
          ...[...scripts].filter(isUnlisted).map((fileName) => `<link rel="modulepreload" fetchpriority="low" crossorigin href="${base}${fileName}">`),
          ...[...styles].filter(isUnlisted).map((fileName) => `<link rel="preload" as="style" fetchpriority="low" crossorigin href="${base}${fileName}">`),
        ]
        return html.replace('</head>', `${WORKSPACE_PRELOADS_START}${links.join('')}${WORKSPACE_PRELOADS_END}</head>`)
      },
    },
  }
}

/** Puts the modules that `roots` load, and the entry does not, in one `workspace` chunk. */
export function workspaceStartupChunk(roots: string[]): Rolldown.OutputOptions {
  let startup: Set<string> | null = null
  const name = (id: string, context: Rolldown.ChunkingContext) => {
    if (!startup) {
      const closure = (from: string[]) => {
        const seen = new Set<string>()
        const queue = [...from]
        while (queue.length > 0) {
          const next = queue.pop()!
          if (seen.has(next)) continue
          seen.add(next)
          queue.push(...(context.getModuleInfo(next)?.importedIds ?? []))
        }
        return seen
      }
      const entryGraph = closure(builtModuleIds.filter((each) => context.getModuleInfo(each)?.isEntry))
      const rootIds = roots.map((root) => {
        const match = builtModuleIds.find((each) => each.endsWith(root))
        if (!match) throw new Error(`The startup module ${root} is missing from the build`)
        return match
      })
      startup = new Set([...closure(rootIds)].filter((each) => !entryGraph.has(each) && !each.startsWith('\0') && !each.includes('/node_modules/')))
    }
    return startup.has(id) ? 'workspace' : null
  }
  return {
    // Without its dependencies in the group, only strict order keeps modules running in source order.
    strictExecutionOrder: true,
    codeSplitting: { groups: [{ name, includeDependenciesRecursively: false }] },
  }
}
