import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sandboxThemeCss, SOLUS_THEME_SNAPSHOT, wrapSandboxDocument } from '@solus/contracts/artifact-sandbox'
import { extract } from './grade'

interface Item {
  id: number
  case: string
  prompt: string
  rubric: string
  choices: { label: string; answer: string }[]
}

export function gallery(review: Item[]) {
  const items = review.map((item) => ({
    ...item,
    choices: item.choices.map(({ label, answer }) => {
      const html = extract(answer)
      return html ? { label, html } : { label, text: answer }
    }),
  }))
  const theme = (key: 'light' | 'dark') =>
    sandboxThemeCss(key === 'dark', (name) => SOLUS_THEME_SNAPSHOT[key][name])
  const data = {
    items,
    light: theme('light'),
    dark: theme('dark'),
    shell: wrapSandboxDocument('', '/*THEME*/', true),
  }
  // Keep arbitrary sample HTML out of the gallery's DOM and the host's local image inliner.
  const encoded = Buffer.from(JSON.stringify(data)).toString('base64')
  return readFileSync(join(import.meta.dir, 'gallery.html'), 'utf8').replace('EVAL_PAYLOAD', encoded)
}
