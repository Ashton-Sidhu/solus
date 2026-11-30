import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SOLUS_CALLOUT_COLORS, type CalloutKind } from '../../apps/mobile/src/lib/solusThemeColors'

const workspaceCss = readFileSync(join(import.meta.dir, '../../packages/workspace-ui/src/workspace.css'), 'utf8')
const proseCss = readFileSync(join(import.meta.dir, '../../packages/workspace-ui/src/prose.css'), 'utf8')

/** The declarations of the first block that opens with `selector`. */
function declarations(selector: string): Map<string, string> {
  const start = workspaceCss.indexOf(`\n${selector} {`)
  const body = workspaceCss.slice(start, workspaceCss.indexOf('\n}', start))
  return new Map([...body.matchAll(/^\s*(--[a-z0-9-]+):\s*(.+?);/gm)].map((match) => [match[1], match[2].trim()]))
}

const KINDS: CalloutKind[] = ['note', 'tip', 'important', 'warning', 'caution']

describe('a callout looks the same on every client', () => {
  test('the phone draws each kind in the colour desktop and web use', () => {
    // WHY: desktop and web read --solus-callout-* from workspace.css; the phone
    // cannot, so it keeps a copy. A copy that drifts shows a warning in one
    // colour on the desktop and another on the phone.
    const themes = { light: declarations(':root'), dark: declarations('.dark') }
    for (const appearance of ['light', 'dark'] as const) {
      for (const kind of KINDS) {
        expect({ appearance, kind, color: SOLUS_CALLOUT_COLORS[appearance][kind].color })
          .toEqual({ appearance, kind, color: themes[appearance].get(`--solus-callout-${kind}`)! })
      }
    }
  })

  test('every kind has its own colour and icon in prose', () => {
    // WHY: the kind is read from colour and icon before the label. A kind that
    // falls back to the note's look reads as a note.
    for (const kind of KINDS.filter((kind) => kind !== 'note')) {
      const rule = proseCss.slice(proseCss.indexOf(`.prose-callout[data-kind="${kind}"]`))
      const block = rule.slice(0, rule.indexOf('}'))
      expect(block).toContain(`--prose-callout-color: var(--solus-callout-${kind});`)
      expect(block).toContain('--prose-callout-icon: url("data:image/svg+xml,')
    }
  })
})
