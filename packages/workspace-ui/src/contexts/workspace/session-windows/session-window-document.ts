import { followThemeCss } from '../../app/theme-css'
import { focusedOwnerWindow, ownerWindowOf, type OwnerWindow } from '../../../lib/owner-window'

const STYLE_SOURCES = 'style, link[rel="stylesheet"]'
const CODEMIRROR_CLASS_PREFIX = '\u037c'

function mirroredStyles(): Set<Element> {
  return new Set([...document.head.querySelectorAll(STYLE_SOURCES)]
    .filter((source) => !source.textContent?.includes(CODEMIRROR_CLASS_PREFIX)))
}

function writeStandardsDocument(child: Document): void {
  child.open()
  child.write('<!doctype html><html><head></head><body></body></html>')
  child.close()
}

function mirrorHeadStyles(child: Document): () => void {
  const copies = new Map<Element, Element>()
  const sync = () => {
    const sources = mirroredStyles()
    for (const [source, copy] of copies) {
      if (sources.has(source)) continue
      copy.remove()
      copies.delete(source)
    }
    let preceding: Element | null = null
    for (const source of sources) {
      const previous = copies.get(source)
      if (previous?.isEqualNode(source)) {
        preceding = previous
        continue
      }
      const copy = child.importNode(source, true)
      if (previous) previous.replaceWith(copy)
      else if (preceding) preceding.after(copy)
      else child.head.prepend(copy)
      copies.set(source, copy)
      preceding = copy
    }
  }
  sync()
  const observer = new MutationObserver(sync)
  observer.observe(document.head, { childList: true, subtree: true, characterData: true })
  return () => observer.disconnect()
}

function mirrorRootAttributes(child: Document): () => void {
  const source = document.documentElement
  const target = child.documentElement
  const sync = () => {
    for (const name of target.getAttributeNames()) if (!source.hasAttribute(name)) target.removeAttribute(name)
    for (const name of source.getAttributeNames()) target.setAttribute(name, source.getAttribute(name) ?? '')
  }
  sync()
  const observer = new MutationObserver(sync)
  observer.observe(source, { attributes: true })
  return () => observer.disconnect()
}

function mirrorThemeCss(childWindow: OwnerWindow): () => void {
  const sheet = new childWindow.CSSStyleSheet()
  childWindow.document.adoptedStyleSheets = [sheet]
  return followThemeCss((css) => sheet.replaceSync(css))
}

async function stylesLoaded(child: Document): Promise<void> {
  const pending = [...child.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter((link) => !link.sheet)
  await Promise.all(pending.map((link) => new Promise<void>((resolve) => {
    link.addEventListener('load', () => resolve(), { once: true })
    link.addEventListener('error', () => resolve(), { once: true })
  })))
}

function acceptChildInstances(childWindow: OwnerWindow): void {
  const childTypes = Object.getOwnPropertyDescriptors(childWindow)
  for (const [name, { value: type }] of Object.entries(Object.getOwnPropertyDescriptors(window))) {
    const childType = childTypes[name]?.value
    if (!(type instanceof Function) || !childType?.prototype || type === childType) continue
    const { prototype } = type
    const isCheckedType = [Node, Event, Blob, Range, Selection, DataTransfer, FileList]
      .some((checked) => type === checked || prototype instanceof checked)
    if (isCheckedType) Object.setPrototypeOf(childType.prototype, prototype)
  }
}

const resizeNudges = new WeakMap<OwnerWindow, ResizeObserver>()
let deliversChildResizes = false

function deliverChildResizes(): void {
  if (deliversChildResizes) return
  deliversChildResizes = true
  const observe = ResizeObserver.prototype.observe
  ResizeObserver.prototype.observe = function (target, options) {
    observe.call(this, target, options)
    const childWindow = ownerWindowOf(target)
    if (childWindow === window) return
    let nudge = resizeNudges.get(childWindow)
    if (!nudge) {
      nudge = new childWindow.ResizeObserver(() => void requestAnimationFrame(() => {}))
      resizeNudges.set(childWindow, nudge)
    }
    nudge.observe(target, options)
  }
}

let usesFocusedClipboard = false

function useFocusedClipboard(): void {
  if (usesFocusedClipboard) return
  usesFocusedClipboard = true
  const mainClipboard = navigator.clipboard
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    get: () => {
      const focused = focusedOwnerWindow()
      return focused && focused !== window ? focused.navigator.clipboard : mainClipboard
    },
  })
}

export function prepareSessionWindowDocument(childWindow: OwnerWindow) {
  const child = childWindow.document
  writeStandardsDocument(child)
  deliverChildResizes()
  useFocusedClipboard()
  acceptChildInstances(childWindow)
  child.body.style.cssText = document.body.style.cssText
  const stops = [mirrorHeadStyles(child), mirrorRootAttributes(child), mirrorThemeCss(childWindow)]
  const root = document.createElement('div')
  root.id = 'root'
  child.body.append(root)
  return {
    root,
    ready: stylesLoaded(child),
    stop: () => { for (const stop of stops) stop() },
  }
}
