import type { SettingsContext } from '../../../contexts'
import { verticalReorder } from '../../../lib/vertical-reorder'
import { movePanelItem } from './panel-order'
import './panel-reorder.css'

function siblings(item: HTMLElement) {
  return Array.from(item.parentElement!.querySelectorAll<HTMLElement>(':scope > [data-panel-item]'))
    .filter((node) => node.offsetHeight)
}

function scrollParent(parent: HTMLElement, root: HTMLElement) {
  for (let node = parent; node !== root && node.parentElement; node = node.parentElement) {
    if (getComputedStyle(node).overflowY === 'auto') return node
  }
  return root
}

export function panelReorder(root: HTMLElement, settings: SettingsContext) {
  return verticalReorder(root, {
    source(target) {
      const handle = target.closest('[data-panel-drag]')
      return handle?.closest<HTMLElement>('[data-panel-item]')
    },
    keyboardSource(target) {
      const item = target.closest<HTMLElement>('[data-panel-item]')
      if (item?.hasAttribute('data-panel-section') && !target.hasAttribute('data-panel-drag')) return null
      return item
    },
    siblings,
    scroller: (source) => scrollParent(source.parentElement!, root),
    bounds: (source) => source.parentElement!.closest('[data-panel-section]') ?? source.parentElement!,
    move(source, target) {
      const order = movePanelItem(settings.projectPanelOrder, source.dataset.panelItem!, target.dataset.panelItem!)
      if (order) settings.setPersonal('projectPanelOrder', order)
    },
  })
}
