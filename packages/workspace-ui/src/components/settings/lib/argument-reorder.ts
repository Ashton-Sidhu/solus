import { verticalReorder } from '../../../lib/vertical-reorder'
import type { McpArguments } from './mcp-arguments.svelte'

function scrollParent(list: HTMLElement): HTMLElement {
  for (let node = list.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node
  }
  return document.documentElement
}

export function argumentReorder(list: HTMLElement, args: McpArguments): () => void {
  const reorder = verticalReorder(list, {
    source: (target) => target.closest('[data-argument-handle]')?.closest<HTMLElement>('[data-argument-line]'),
    siblings: () => Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-argument-line]')),
    scroller: () => scrollParent(list),
    move: (source, target, placement) => args.moveLine(Number(source.dataset.argumentLine), Number(target.dataset.argumentLine), placement),
  })
  return () => reorder.destroy()
}
