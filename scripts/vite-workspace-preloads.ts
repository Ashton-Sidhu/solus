import type { Plugin } from 'vite'
import type { GetManualChunk } from 'rollup'

const WORKSPACE_PRELOADS_START = '<!--solus:workspace-preloads-->'
const WORKSPACE_PRELOADS_END = '<!--/solus:workspace-preloads-->'

export function workspaceStartupPreloads(roots: string[]): Plugin {
  let base = '/'
  return {
    name: 'solus-workspace-startup-preloads',
    apply: 'build',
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
          const chunk = chunks.find((each) => each.isDynamicEntry && each.moduleIds.some((id) => id.endsWith(root)))
          if (!chunk) throw new Error(`The startup module ${root} is missing from the build`)
          visit(chunk.fileName)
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

export function workspaceStartupChunk(roots: string[]): GetManualChunk {
  let startup: Set<string> | null = null
  return (id, { getModuleIds, getModuleInfo }) => {
    if (!startup) {
      const closure = (from: string[]) => {
        const seen = new Set<string>()
        const queue = [...from]
        while (queue.length > 0) {
          const next = queue.pop()!
          if (seen.has(next)) continue
          seen.add(next)
          queue.push(...(getModuleInfo(next)?.importedIds ?? []))
        }
        return seen
      }
      const ids = [...getModuleIds()]
      const entryGraph = closure(ids.filter((each) => getModuleInfo(each)?.isEntry))
      const rootIds = roots.map((root) => {
        const match = ids.find((each) => each.endsWith(root))
        if (!match) throw new Error(`The startup module ${root} is missing from the build`)
        return match
      })
      startup = new Set([...closure(rootIds)].filter((each) => !entryGraph.has(each) && !each.startsWith('\0') && !each.includes('/node_modules/')))
    }
    return startup.has(id) ? 'workspace' : null
  }
}
