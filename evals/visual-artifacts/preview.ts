import { join } from 'node:path'
import type { Browser } from 'playwright-core'
import { sandboxThemeCss, SOLUS_THEME_SNAPSHOT, wrapSandboxDocument } from '@solus/contracts/artifact-sandbox'
import type { View } from './grade'

export async function preview(browser: Browser, html: string, out: string, prefix: string) {
  const views: View[] = []
  if (!html) return views
  for (const theme of ['light', 'dark'] as const) {
    const css = sandboxThemeCss(theme === 'dark', (key) => SOLUS_THEME_SNAPSHOT[theme][key])
    const documentHtml = wrapSandboxDocument(html, css, true)
    for (const width of [390, 736, 1088]) {
      const name = `${prefix}-${theme}-${width}.png`
      const page = await browser.newPage({
        viewport: { width, height: 800 },
        colorScheme: theme,
        offline: true,
        reducedMotion: 'reduce',
      })
      try {
        page.setDefaultTimeout(10000)
        const errors = new Set<string>()
        page.on('pageerror', (error) => errors.add(error.message))
        page.on('console', (line) => {
          if (line.type() === 'error') errors.add(line.text())
        })
        await page.route('**/*', (route) => route.abort())
        await page.setContent(
          '<style>body{margin:0}iframe{border:0;display:block;width:100%;height:800px}</style><iframe sandbox="allow-scripts"></iframe>',
        )
        const frame = page.locator('iframe')
        await frame.evaluate(
          (element, src) =>
            new Promise<void>((resolve) => {
              element.addEventListener('load', () => resolve(), { once: true })
              element.setAttribute('srcdoc', src)
            }),
          documentHtml,
        )
        const body = page.frameLocator('iframe').locator('body')
        const size = await body.evaluate(async (element) => {
          await document.fonts.ready
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return {
            height: Math.ceil(Math.max(element.getBoundingClientRect().height, element.scrollHeight)),
            overflow: Math.max(document.documentElement.scrollWidth, element.scrollWidth) - innerWidth,
            empty: !document.body.innerText.trim() && !element.querySelector('svg,canvas,img,video'),
          }
        })
        await frame.evaluate(
          (element, height) => {
            element.style.height = height + 'px'
          },
          Math.min(4096, Math.max(1, size.height)),
        )
        await frame.screenshot({ path: join(out, name), animations: 'disabled' })
        views.push({ name, overflow: size.overflow, empty: size.empty, errors: [...errors] })
      } finally {
        await page.close()
      }
    }
  }
  return views
}
