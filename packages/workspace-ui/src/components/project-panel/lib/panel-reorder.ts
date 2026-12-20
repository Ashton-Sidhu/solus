import { tick } from 'svelte'
import type { SettingsContext } from '../../../contexts'
import { movePanelItem } from './panel-order'
import './panel-reorder.css'

export function panelReorder(root: HTMLElement, settings: SettingsContext) {
  let source: HTMLElement | null = null
  let marker: HTMLElement | null = null

  function clearMarker() {
    if (marker) delete marker.dataset.panelDrop
    marker = null
  }

  function end() {
    clearMarker()
    if (source) delete source.dataset.panelDragging
    source = null
  }

  function start(event: DragEvent) {
    if (!(event.target instanceof HTMLElement) || !event.dataTransfer || !event.target.hasAttribute('data-panel-drag')) return
    source = event.target.closest('[data-panel-item]')
    if (!source) return
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-solus-panel-item', source.dataset.panelItem!)
    source.dataset.panelDragging = ''
    event.stopPropagation()
  }

  function place(event: DragEvent) {
    if (!source || !(event.target instanceof Element)) return
    event.stopPropagation()
    const selector = source.hasAttribute('data-panel-section') ? '[data-panel-section]' : '[data-panel-item]'
    const target = event.target.closest<HTMLElement>(selector)
    if (target !== marker) clearMarker()
    if (!target || !root.contains(target) || target === source) return
    if (marker === target && event.type === 'dragover') {
      event.preventDefault()
      return
    }
    const move = movePanelItem(settings.projectPanelOrder, source.dataset.panelItem!, target.dataset.panelItem!)
    if (!move) return clearMarker()
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    if (event.type === 'drop') {
      end()
      settings.setPersonal('projectPanelOrder', move.order)
    } else {
      marker = target
      target.dataset.panelDrop = move.after ? 'after' : 'before'
    }
  }

  function leave(event: DragEvent) {
    if (!(event.relatedTarget instanceof Node) || !root.contains(event.relatedTarget)) clearMarker()
  }

  function keydown(event: KeyboardEvent) {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || !(event.target instanceof HTMLElement)) return
    const item = event.target.closest<HTMLElement>('[data-panel-item]')
    if (!item?.parentElement || event.target.closest('input, textarea, [contenteditable]')) return
    if (item.hasAttribute('data-panel-section') && !event.target.hasAttribute('data-panel-drag')) return
    event.preventDefault()
    event.stopPropagation()
    const down = event.key === 'ArrowDown'
    const peers = Array.from(item.parentElement.querySelectorAll<HTMLElement>(':scope > [data-panel-item]')).filter((node) => node.offsetHeight)
    const neighbor = peers[peers.indexOf(item) + (down ? 1 : -1)]
    if (!neighbor) return
    const move = movePanelItem(settings.projectPanelOrder, item.dataset.panelItem!, neighbor.dataset.panelItem!)
    if (!move) return
    const focus = event.target
    settings.setPersonal('projectPanelOrder', move.order)
    void tick().then(() => {
      focus.focus({ preventScroll: true })
      item.scrollIntoView({ block: 'nearest' })
    })
  }

  const controller = new AbortController()
  const options = { signal: controller.signal }
  root.addEventListener('dragstart', start, options)
  root.addEventListener('dragover', place, options)
  root.addEventListener('dragleave', leave, options)
  root.addEventListener('drop', place, options)
  root.addEventListener('dragend', end, options)
  root.addEventListener('keydown', keydown, { ...options, capture: true })
  return { destroy: () => controller.abort() }
}
