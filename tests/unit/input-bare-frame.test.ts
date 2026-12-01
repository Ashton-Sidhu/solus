import { plugin } from 'bun'
import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { compile, compileModule } from 'svelte/compiler'
import { render } from 'svelte/server'

// A field inside a frame of its own must draw no frame at all. Removing the
// frame class by class once left the rest shadow behind, which drew a faint
// second outline inside the secret request's bar.
const transpiler = new Bun.Transpiler({ loader: 'ts' })
const workspaceUi = new URL('../../packages/workspace-ui/src/', import.meta.url).pathname

// The renderer's own alias reaches folders and `.js` names that Vite resolves
// and Bun does not, so each compiled module gets absolute paths instead.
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
    build.onLoad({ filter: /\.svelte\.(ts|js)$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8')
      const code = path.endsWith('.ts') ? transpiler.transformSync(source) : source
      return { contents: withResolvedAliases(compileModule(code, { filename: path, generate: 'server' }).js.code), loader: 'js' }
    })
  },
})

const { Input } = await import('../../packages/workspace-ui/src/components/ui/input/index.ts')

function inputClass(props: { bare?: boolean; class?: string }): string {
  const body = render(Input, { props: { dictation: false, ...props } }).body
  const match = body.match(/<input[^>]*\sclass="([^"]*)"/)
  if (!match) throw new Error(`no input rendered: ${body}`)
  return match[1]
}

test('a framed field draws its border, fill, and rest shadow', () => {
  const classes = inputClass({}).split(' ')
  expect(classes).toContain('border')
  expect(classes).toContain('shadow-xs/5')
  expect(classes).toContain('bg-(--solus-form-input-bg)')
})

test('a bare field draws no border, fill, shadow, focus ring, or padding', () => {
  const classes = inputClass({ bare: true, class: 'h-7' }).split(' ')
  expect(classes.filter((name) => /^(border|shadow|bg-|rounded|px-|py-|focus-visible:ring|h-8$)/.test(name))).toEqual([])
  expect(classes).toContain('h-7')
})
