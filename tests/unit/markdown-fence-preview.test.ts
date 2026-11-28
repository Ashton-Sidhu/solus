import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { createServer, type Plugin, type ViteDevServer } from 'vite'
import { isMarkdownFence } from '../../packages/workspace-ui/src/components/conversation/lib/markdown-fence'
import { markdownFencePreviewSource } from '../../packages/workspace-ui/src/components/conversation/lib/markdown-fence-preview'

describe('Markdown fences in a reply', () => {
  it('offers a preview for md and markdown fences only', () => {
    // WHY: the Preview action belongs to Markdown source. A text or mdx fence
    // that rendered as Markdown would show the reader something the agent did not write.
    expect(['md', 'markdown', 'MD', 'markdown title="notes"'].map(isMarkdownFence)).toEqual([true, true, true, true])
    expect(['', 'text', 'mdx', 'html', undefined].map(isMarkdownFence)).toEqual([false, false, false, false, false])
  })

  it('leaves front matter out of the preview and keeps a real rule and heading', () => {
    // WHY: marked reads front matter as a rule and a setext heading. The
    // preview must skip it, but a document that opens with a rule is not YAML.
    expect(markdownFencePreviewSource('---\nname: notes\ndescription: x\n---\n# Notes\n')).toBe('# Notes\n')
    expect(markdownFencePreviewSource('---\nA heading\n---\nText')).toBe('---\nA heading\n---\nText')
  })
})

const RENDERERS_STUB = 'virtual:reply-markdown-renderers.ts'
const FENCE_STUB = 'virtual:fence-stub.svelte'

/** The reply's renderer map, with its leaves replaced: a nested fence shows its
 *  language and text. The parser, options, and extensions stay real. */
function rendererStubs(): Plugin {
  return {
    name: 'markdown-fence-preview-stubs',
    enforce: 'pre',
    resolveId(source) {
      if (source.endsWith('reply-markdown-renderers')) return RENDERERS_STUB
      if (source === FENCE_STUB) return FENCE_STUB
    },
    load(id) {
      if (id === RENDERERS_STUB) return `import Fence from '${FENCE_STUB}'; export const replyMarkdownRenderers = { code: Fence }`
      if (id === FENCE_STUB) return '<script>let { lang, text } = $props();</script><pre data-fence={lang}>{text}</pre>'
    },
  }
}

describe('Markdown fence preview renderer', () => {
  let server: ViteDevServer

  beforeAll(async () => {
    server = await createServer({
      configFile: false,
      root: 'packages/workspace-ui',
      optimizeDeps: { noDiscovery: true },
      plugins: [rendererStubs(), svelte({ compilerOptions: { runes: true, dev: false } })],
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'error',
    })
  }, 120_000)

  afterAll(async () => {
    await server.close()
  })

  it('renders the fence with the reply renderer', async () => {
    const [{ default: Preview }, { render }] = await Promise.all([
      server.ssrLoadModule('/src/components/conversation/MarkdownFencePreview.svelte'),
      server.ssrLoadModule('svelte/server'),
    ])
    const { body: markup } = render(Preview, { props: { text: '---\nname: notes\n---\n# Release notes\n\nThis is **ready**.\n\n```ts\nconst x = 1\n```\n' } })
    const body = markup.replaceAll(/<!--.*?-->/g, '')
    // WHY: the preview must read as the reply would, through the same
    // renderer map, so a nested fence still reaches the reply's fence renderer.
    expect(body).toContain('<h1 id="release-notes">Release notes</h1>')
    expect(body).toContain('<strong>ready</strong>')
    expect(body).toContain('<pre data-fence="ts">const x = 1</pre>')
    expect(body).not.toContain('name: notes')
  }, 120_000)
})
