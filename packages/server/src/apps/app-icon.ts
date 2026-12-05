import { createHash } from 'node:crypto'
import { SaxesParser } from 'saxes'
import { APP_ICON_FILE, MAX_APP_ICON_BYTES } from '@solus/contracts/apps'


const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'
const REFUSED_ELEMENTS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'image', 'audio', 'video', 'canvas', 'html', 'body'])
const OUTSIDE_URL = /url\(\s*(?!['"]?#)/iu

interface IconFacts {
  root: { isSvg: boolean; hasViewBox: boolean } | null
  malformed: string | null
  problem: string | null
}

export function appIconHash(svg: string): string {
  return createHash('sha256').update(svg).digest('hex')
}

export function appIconProblem(bytes: Uint8Array): string | null {
  if (bytes.byteLength > MAX_APP_ICON_BYTES) return `${APP_ICON_FILE} is ${bytes.byteLength} bytes. An icon can be at most ${MAX_APP_ICON_BYTES} bytes (64 KiB). Simplify or minify it.`
  let svg: string
  try {
    svg = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return `${APP_ICON_FILE} is not UTF-8 text. Write it as an SVG file, as a vector editor exports it.`
  }
  if (/<!(?:DOCTYPE|ENTITY)/iu.test(svg)) return `${APP_ICON_FILE} declares a DOCTYPE or an entity. Remove it.`
  const found: IconFacts = { root: null, malformed: null, problem: null }
  const parser = new SaxesParser({ xmlns: true })
  parser.on('error', (error) => {
    found.malformed ??= (error.message.split('\n')[0] ?? error.message).replace(/\.$/u, '')
  })
  parser.on('processinginstruction', (instruction) => {
    found.problem ??= `${APP_ICON_FILE} has a <?${instruction.target}?> instruction. Remove it: an icon loads no stylesheet or other file.`
  })
  parser.on('opentag', (tag) => {
    if (found.root === null) found.root = { isSvg: tag.local === 'svg' && tag.uri === SVG_NAMESPACE, hasViewBox: 'viewBox' in tag.attributes }
    if (found.problem !== null) return
    if (REFUSED_ELEMENTS.has(tag.local.toLowerCase()) || tag.uri === XHTML_NAMESPACE) {
      found.problem = `${APP_ICON_FILE} has a <${tag.name}> element. Remove it: an icon has only SVG shapes, and runs no script.`
      return
    }
    for (const attribute of Object.values(tag.attributes)) {
      const name = attribute.local.toLowerCase()
      const value = attribute.value.trim()
      if (name.startsWith('on')) found.problem = `${APP_ICON_FILE} has an ${attribute.name} attribute on <${tag.name}>. Remove it: an icon runs no script.`
      else if (name === 'href' && !value.startsWith('#')) found.problem = `${APP_ICON_FILE} links <${tag.name}> to ${value}. Link only to an element of the icon, as href="#shape".`
      else if (name === 'attributename' && value.toLowerCase().endsWith('href')) found.problem = `${APP_ICON_FILE} animates a link on <${tag.name}>. Remove the animation.`
      else if (OUTSIDE_URL.test(value)) found.problem = `${APP_ICON_FILE} names a file in ${attribute.name} on <${tag.name}>. Use only url(#id) of an element of the icon.`
      if (found.problem !== null) return
    }
  })
  const checkStyleText = (text: string) => {
    if (found.problem === null && (OUTSIDE_URL.test(text) || /@import/iu.test(text))) found.problem = `${APP_ICON_FILE} names a file in a style. Use only url(#id) of an element of the icon.`
  }
  parser.on('text', checkStyleText)
  parser.on('cdata', checkStyleText)
  try {
    parser.write(svg).close()
  } catch {
  }
  const { root, malformed, problem } = found
  if (malformed !== null || root === null) return `${APP_ICON_FILE} is not well-formed XML: ${malformed ?? 'it has no root element'}. Write it as an SVG file, as a vector editor exports it.`
  if (!root.isSvg) return `${APP_ICON_FILE} must have one <svg xmlns="${SVG_NAMESPACE}"> root element.`
  if (!root.hasViewBox) return `${APP_ICON_FILE} has no viewBox on its <svg> element. Add one, as viewBox="0 0 64 64", so the icon scales to each size.`
  return problem
}
