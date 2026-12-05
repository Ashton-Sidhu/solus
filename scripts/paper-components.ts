import { mkdirSync, writeFileSync } from 'node:fs'
import type { Page } from 'playwright'
import { openApp } from './agent/open-app'

const out = process.argv[2] ?? '.solus-local/paper-components'
const port = process.env.PORT
if (!port) throw new Error('PORT is required')
mkdirSync(out, { recursive: true })

async function serialize(page: Page, find: string, name: string) {
  const html = await page.evaluate(({ find }) => {
    const locate = new Function(`return (${find})`)() as () => Element | null
    const rootElement = locate()
    if (!rootElement) return null
    const family = (value: string) => /mono|JetBrains|Geist Mono/i.test(value) ? 'JetBrains Mono' : 'SF Pro'
    const px = (value: string) => value.replace(/(\d+\.\d+)px/g, (_, n) => `${Math.round(Number(n) * 10) / 10}px`)
    const walk = (node: Element, isRoot: boolean): string => {
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return ''
      if (node.getAttribute('data-slot') === 'skeleton') return ''
      const box = node.getBoundingClientRect()
      if (box.width === 0 && box.height === 0) return ''
      if (node instanceof SVGSVGElement) {
        const clone = node.cloneNode(true) as SVGSVGElement
        clone.removeAttribute('class')
        clone.setAttribute('width', String(Math.round(box.width)))
        clone.setAttribute('height', String(Math.round(box.height)))
        const color = style.color
        return clone.outerHTML.replace(/<!--[^>]*-->/g, '').replace(/currentColor/g, color).replace(/ class="[^"]*"/g, '').replace(/<svg/, `<svg style="flex-shrink:0;display:block;color:${color}"`)
      }
      const rules: string[] = []
      const add = (property: string, value: string) => rules.push(`${property}:${px(value)}`)
      add('display', style.display === 'inline' ? 'inline' : style.display.includes('flex') ? 'flex' : style.display.includes('grid') ? 'grid' : 'block')
      if (style.display.includes('flex')) {
        if (style.flexDirection !== 'row') add('flex-direction', style.flexDirection)
        if (style.alignItems !== 'normal') add('align-items', style.alignItems)
        if (style.justifyContent !== 'normal') add('justify-content', style.justifyContent)
        if (style.flexWrap !== 'nowrap') add('flex-wrap', style.flexWrap)
        if (style.columnGap !== 'normal' && style.columnGap !== '0px') add('gap', style.rowGap === style.columnGap ? style.columnGap : `${style.rowGap} ${style.columnGap}`)
      }
      if (style.display.includes('grid')) {
        add('grid-template-columns', style.gridTemplateColumns)
        if (style.columnGap !== 'normal') add('column-gap', style.columnGap)
        if (style.rowGap !== 'normal') add('row-gap', style.rowGap)
      }
      if (style.flexGrow !== '0') add('flex-grow', style.flexGrow)
      if (style.flexShrink === '0') add('flex-shrink', '0')
      if (style.minWidth === '0px') add('min-width', '0px')
      const hasElementChildren = [...node.children].some((child) => getComputedStyle(child).display !== 'none')
      if (isRoot || !hasElementChildren || style.flexShrink === '0' || /^(img|input|textarea|button)$/i.test(node.tagName)) {
        add('width', `${Math.round(box.width * 10) / 10}px`)
        add('height', `${Math.round(box.height * 10) / 10}px`)
      }
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const padding = style.getPropertyValue(`padding-${side}`)
        if (padding !== '0px') add(`padding-${side}`, padding)
        const margin = style.getPropertyValue(`margin-${side}`)
        if (margin !== '0px' && !margin.startsWith('-')) add(`margin-${side}`, margin)
        const width = style.getPropertyValue(`border-${side}-width`)
        const borderStyle = style.getPropertyValue(`border-${side}-style`)
        if (width !== '0px' && borderStyle !== 'none') add(`border-${side}`, `${width} ${borderStyle} ${style.getPropertyValue(`border-${side}-color`)}`)
      }
      if (style.borderRadius !== '0px') add('border-radius', parseFloat(style.borderRadius) > 999 ? '999px' : style.borderRadius)
      if (style.backgroundColor !== 'rgba(0, 0, 0, 0)') add('background-color', style.backgroundColor)
      if (style.backgroundImage !== 'none' && style.backgroundImage.includes('gradient')) add('background-image', style.backgroundImage)
      if (style.boxShadow !== 'none') add('box-shadow', style.boxShadow)
      if (style.opacity !== '1') add('opacity', style.opacity)
      if (style.overflow.includes('hidden') || style.overflow.includes('clip')) add('overflow', 'hidden')
      if (style.position === 'absolute') {
        const parent = (node as HTMLElement).offsetParent?.getBoundingClientRect()
        if (parent) {
          add('position', 'absolute')
          add('left', `${Math.round(box.left - parent.left)}px`)
          add('top', `${Math.round(box.top - parent.top)}px`)
        }
      }
      if (style.position === 'relative' || style.position === 'sticky') add('position', 'relative')
      const textOnly = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent?.trim())
      if (textOnly || isRoot || node.tagName === 'INPUT') {
        add('font-family', family(style.fontFamily))
        add('font-size', style.fontSize)
        add('font-weight', style.fontWeight)
        add('line-height', style.lineHeight === 'normal' ? `${Math.round(parseFloat(style.fontSize) * 1.2)}px` : style.lineHeight)
        add('color', style.color)
        if (style.letterSpacing !== 'normal') add('letter-spacing', style.letterSpacing)
        if (style.textTransform !== 'none') add('text-transform', style.textTransform)
        if (style.whiteSpace !== 'normal') add('white-space', style.whiteSpace)
        if (style.textAlign !== 'start') add('text-align', style.textAlign)
      }
      let inner = ''
      if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') {
        const input = node as HTMLInputElement
        const placeholder = getComputedStyle(node, '::placeholder').color
        inner = input.value ? input.value : `<span style="color:${placeholder}">${input.placeholder}</span>`
      } else {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) {
            const text = child.textContent?.replace(/\s+/g, ' ') ?? ''
            if (text.trim()) inner += text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
          } else if (child.nodeType === 1) inner += walk(child as Element, false)
        }
      }
      return `<div style="${rules.join(';')}">${inner}</div>`
    }
    return walk(rootElement, true)
  }, { find })
  if (!html) { console.log(name, 'NOT FOUND'); return }
  writeFileSync(`${out}/${name}.html`, html)
  console.log(name, html.length)
}

const near = (text: string, alsoContains: string) => `() => {
  const all = [...document.querySelectorAll('body *')].filter((el) => el.children.length === 0 && el.textContent?.trim() === ${JSON.stringify(text)})
  for (const start of all) { let el = start; while (el && !(el.textContent ?? '').includes(${JSON.stringify(alsoContains)})) el = el.parentElement; if (el) return el }
  return null
}`

const { browser, page } = await openApp(`http://127.0.0.1:${port}`)
try {
  await page.waitForTimeout(800)
  await serialize(page, `() => document.querySelector('[data-slot="session-sidebar"]')`, 'sidebar')
  await serialize(page, `() => document.querySelector('[data-slot="breadcrumb"]')?.parentElement`, 'header-breadcrumb')
  await serialize(page, `() => document.querySelector('[data-slot="composer"]')`, 'composer')
  await page.locator('[aria-label="Automations"]').first().click(); await page.waitForTimeout(900)
  await serialize(page, near('Automations', 'synced'), 'page-header')
  await serialize(page, near('Computer maintenance', 'Sundays at 3:00 AM'), 'list-row')
  await serialize(page, `() => { let el = document.querySelector('[data-slot="input-wrap"]'); while (el && !el.textContent?.includes('Create')) el = el.parentElement; return el }`, 'describe-input')
  await serialize(page, near('Start from scratch', 'New automation'), 'start-row-with-primary-button')
  await page.locator('[aria-label="Pull requests"]').first().click(); await page.waitForTimeout(900)
  await serialize(page, `() => document.querySelector('input[placeholder^="Search pull requests"]')?.closest('div')?.parentElement?.parentElement`, 'search-toolbar')
  await serialize(page, `() => document.querySelector('[data-slot="empty"]')`, 'empty-state')
  await page.locator('[aria-label="Issues"]').first().click(); await page.waitForTimeout(900)
  await serialize(page, `() => (${near('GitHub', 'Repositories and Projects')})()?.closest('button, a, [role=button]')`, 'source-card')
  await page.locator('[aria-label="Settings"]').first().click(); await page.waitForTimeout(900)
  await serialize(page, `() => [...document.querySelectorAll('[data-slot="sidebar"]')].find((el) => el.textContent?.includes('Keybindings'))`, 'settings-nav')
  await serialize(page, near('Projects folder', 'Name sessions automatically'), 'settings-card')
  await serialize(page, `() => [...document.querySelectorAll('h1,h2')].find((el) => el.textContent?.trim() === 'General')?.parentElement`, 'settings-title')
} finally { await browser.close() }
