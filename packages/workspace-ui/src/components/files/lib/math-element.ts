import type { MathNode } from './office-math'

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'

function build(doc: Document, node: MathNode): Element {
  const element = doc.createElementNS(MATHML_NS, node.tag)
  for (const [name, value] of Object.entries(node.attrs ?? {})) {
    if (value !== undefined) element.setAttribute(name, value)
  }
  if (node.text !== undefined) element.textContent = node.text
  for (const child of node.children ?? []) element.append(build(doc, child))
  return element
}

/** Svelte attachment that draws an equation into its host element. */
export function drawMath(math: MathNode, display: boolean) {
  return (host: HTMLElement) => {
    const root = host.ownerDocument.createElementNS(MATHML_NS, 'math')
    if (display) root.setAttribute('display', 'block')
    root.append(build(host.ownerDocument, math))
    host.replaceChildren(root)
  }
}
