
export type FenceRenderMode = 'block' | 'snippet'

export type MermaidRenderMode = 'diagram' | 'source'

export const HTML_SOURCE_INFO = 'html source'
export const MERMAID_SOURCE_INFO = 'mermaid source'

const SANDBOX_MARKERS = /<(?:style|script|link|svg|canvas)[\s/>]|<!doctype|<html[\s>]/i

export function needsSandbox(html: string): boolean {
  return SANDBOX_MARKERS.test(html)
}

function infoWords(info: string | undefined): string[] {
  return (info ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
}

export function fenceLanguage(info: string | undefined): string {
  return infoWords(info)[0] ?? ''
}

export function isHtmlFence(info: string | undefined): boolean {
  return fenceLanguage(info) === 'html'
}

export function fenceRenderMode(info: string | undefined, html: string): FenceRenderMode {
  const directives = infoWords(info).slice(1)
  if (directives.includes('render')) return 'block'
  if (directives.includes('source')) return 'snippet'
  return needsSandbox(html) ? 'block' : 'snippet'
}

export function isMermaidFence(info: string | undefined): boolean {
  return fenceLanguage(info) === 'mermaid'
}

export function mermaidRenderMode(info: string | undefined): MermaidRenderMode {
  return infoWords(info).slice(1).includes('source') ? 'source' : 'diagram'
}

export interface ParsedFence {
  raw: string
  info: string
  body: string
}

export function parseFence(src: string): ParsedFence | null {
  const opening = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)\n/.exec(src)
  if (!opening || (opening[1][0] === '`' && opening[2].includes('`'))) return null
  const closing = new RegExp(`^[ ]{0,3}${opening[1][0]}{${opening[1].length},}[ \t]*(?:\n|$)`, 'm')
  const rest = src.slice(opening[0].length)
  const match = closing.exec(rest)
  if (!match) return null
  const body = rest.slice(0, match.index).replace(/\n$/, '')
  return { raw: src.slice(0, opening[0].length + match.index + match[0].length), info: opening[2].trim(), body }
}

export function htmlBlockFence(src: string): { raw: string; html: string; explicit: boolean } | null {
  const fence = parseFence(src)
  if (!fence || !isHtmlFence(fence.info)) return null
  if (fenceRenderMode(fence.info, fence.body) !== 'block') return null
  const explicit = infoWords(fence.info).slice(1).includes('render')
  return { raw: fence.raw, html: fence.body, explicit }
}

function hasMermaidDeclaration(source: string): boolean {
  const declaration = source.split('\n').find((line) => line.trim() && !line.trimStart().startsWith('%%'))?.trim() ?? ''
  return /^(?:flowchart|graph)[ \t]+(?:TB|TD|BT|RL|LR)[ \t]*;?$/.test(declaration)
    || /^(?:sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram)[ \t]*;?$/.test(declaration)
}

export function mermaidBlockFence(src: string): { raw: string; source: string } | null {
  const fence = parseFence(src)
  if (!fence) return null
  if (!isMermaidFence(fence.info) && (fence.info !== '' || !hasMermaidDeclaration(fence.body))) return null
  if (mermaidRenderMode(fence.info) !== 'diagram') return null
  return { raw: fence.raw, source: fence.body }
}

function fenceAround(info: string, body: string): string {
  let longest = 0
  for (const match of body.matchAll(/`+/g)) longest = Math.max(longest, match[0].length)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${info}\n${body}\n${fence}`
}

export function serializeHtmlBlock(html: string, explicit: boolean): string {
  return fenceAround(explicit ? 'html render' : 'html', html)
}

export function serializeMermaidBlock(source: string): string {
  return fenceAround('mermaid', source)
}
