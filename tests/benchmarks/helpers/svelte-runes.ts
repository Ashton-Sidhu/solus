import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileModule } from 'svelte/compiler'

const root = new URL('../../../', import.meta.url)
const client = new URL('node_modules/svelte/src/index-client.js', root).href
const internal = new URL('node_modules/svelte/src/internal/client/index.js', root).href
const transpiler = new Bun.Transpiler({ loader: 'ts' })

export class SvelteRunes {
  readonly directory = mkdtempSync(join(tmpdir(), 'solus-runes-'))

  module(name: string, source: string, rewrite: Record<string, string> = {}): string {
    let code = transpiler.transformSync(source)
    for (const [from, to] of Object.entries(rewrite)) code = code.replaceAll(JSON.stringify(from), JSON.stringify(to)).replaceAll(`'${from}'`, JSON.stringify(to))
    const js = compileModule(code, { filename: `${name}.svelte.js`, generate: 'client' }).js.code
      .replaceAll(/(['"])svelte\/internal\/client\1/g, JSON.stringify(internal))
      .replaceAll(/(['"])svelte\1/g, JSON.stringify(client))
      .replaceAll(/import ['"]svelte\/internal\/disclose-version['"];?/g, '')
    const path = join(this.directory, `${name}.mjs`)
    writeFileSync(path, js)
    return path
  }

  source(name: string, repoPath: string, rewrite: Record<string, string> = {}): string {
    return this.module(name, readFileSync(new URL(repoPath, root), 'utf8'), rewrite)
  }

  static file(repoPath: string): string {
    return new URL(repoPath, root).href
  }

  static runtime(): string {
    return client
  }

  dispose(): void {
    rmSync(this.directory, { recursive: true, force: true })
  }
}
