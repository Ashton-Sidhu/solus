import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

type PaperTokenType = 'color' | 'fontSize' | 'lineHeight' | 'fontWeight' | 'fontFamily' | 'radius'

interface PaperToken {
  type: PaperTokenType
  name: string
  value: string | number
}

const root = join(import.meta.dir, '..')
const theme = process.argv.includes('--dark') ? 'dark' : 'light'
const stylesheet = readFileSync(join(root, 'packages/workspace-ui/src/workspace.css'), 'utf8')
  .replace(/@import[^;]+;/g, '')
  .replace(/@theme(\s+inline)?\s*\{/g, ':root {')

const usedNames = new Set<string>()
for await (const file of new Bun.Glob('packages/workspace-ui/src/components/**/*.svelte').scan(root)) {
  for (const match of readFileSync(join(root, file), 'utf8').matchAll(/(?:\(|var\()(--[a-z0-9-]+)\)/g)) usedNames.add(match[1])
}

const definedNames = [...new Set([...stylesheet.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((match) => match[1]))]

function typeOf(name: string): PaperTokenType | null {
  if (/^--text-.+--line-height$/.test(name)) return 'lineHeight'
  if (/^--text-[a-z0-9-]+$/.test(name)) return 'fontSize'
  if (/^--font-weight-/.test(name)) return 'fontWeight'
  if (/^--solus-([a-z]+-)?font-family$/.test(name)) return 'fontFamily'
  if (/^--radius-/.test(name)) return 'radius'
  if (usedNames.has(name) || /^--color-/.test(name)) return 'color'
  return null
}

const candidates = definedNames
  .map((name) => ({ name, type: typeOf(name) }))
  .filter((candidate): candidate is { name: string; type: PaperTokenType } => candidate.type !== null)

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.setContent(`<html class="${theme}"><head><style>${stylesheet}</style></head><body><div id="sentinel" style="color: rgb(1, 2, 3)"><div id="probe"></div></div></body></html>`)
  const tokens = await page.evaluate((entries) => {
    const probe = document.getElementById('probe') as HTMLDivElement
    const hex = (value: number) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0').toUpperCase()
    const channels = (color: string) => {
      const srgb = color.match(/^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/)
      if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, Number(srgb[4] ?? 1)]
      const rgb = color.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/)
      if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1)]
      return null
    }
    const pixels = (value: string) => {
      probe.style.width = value
      return parseFloat(getComputedStyle(probe).width)
    }
    const resolved: { type: string; name: string; value: string | number }[] = []
    for (const { name, type } of entries) {
      const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
      if (!raw) continue
      if (type === 'color') {
        probe.style.color = ''
        probe.style.color = `rgb(from var(${name}) r g b / alpha)`
        const parts = channels(getComputedStyle(probe).color)
        if (!parts || getComputedStyle(probe).color === 'rgb(1, 2, 3)') continue
        const [red, green, blue, alpha] = parts
        resolved.push({ type, name, value: `#${hex(red)}${hex(green)}${hex(blue)}${alpha >= 1 ? '' : hex(alpha * 255)}` })
      } else if (type === 'fontSize' || type === 'radius') {
        const width = pixels(raw)
        if (Number.isFinite(width)) resolved.push({ type, name, value: `${Math.round(width * 100) / 100}px` })
      } else if (type === 'lineHeight') {
        resolved.push({ type, name: name.replace(/--line-height$/, '-line-height'), value: Number.isFinite(Number(raw)) ? Number(raw) : `${Math.round(pixels(raw) * 100) / 100}px` })
      } else if (type === 'fontWeight') {
        probe.style.fontWeight = raw
        resolved.push({ type, name, value: Number(getComputedStyle(probe).fontWeight) })
      } else {
        resolved.push({ type, name, value: /mono/i.test(raw) ? 'JetBrains Mono' : 'SF Pro' })
      }
    }
    return resolved
  }, candidates)
  process.stdout.write(`${JSON.stringify(tokens as PaperToken[], null, 2)}\n`)
} finally {
  await browser.close()
}
