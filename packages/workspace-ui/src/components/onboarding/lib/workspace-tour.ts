import type { TourRect } from '@solus/client-core/tour-layout'
import { frameChrome } from '../../layout/frame-chrome.store.svelte'
import { isSidebarDrawer } from '../../layout/lib/workspace-body'

const places = '[data-slot="session-sidebar"] nav[aria-label="Places"]'
const sessions = '[data-sidebar-motion-layer]'
const panelButton = '[data-composer-column] [aria-label="Expand project panel"]'

const tourSteps = [
  {
    id: 'prompt',
    title: 'Start with a question',
    body: 'Type a prompt here and send it to start a session. Try “How does this project work?”',
    target: '[data-composer-column] [data-draft-composer], [data-composer-column] [data-composer-surface]',
  },
  {
    id: 'projects',
    title: 'Add a project',
    body: 'Open Projects, then choose New project. Pick the folders you want to work in.',
    target: `${places} [aria-label="Projects"]`,
  },
  {
    id: 'sessions',
    title: 'Pick up where you left off',
    body: 'Each conversation is a session. Open one here or use Search to find it.',
    target: sessions,
  },
  {
    id: 'complete',
    title: 'Mark a session done',
    body: 'Hover over a session and select the check mark. You can find it again in Completed.',
    target: sessions,
  },
  {
    id: 'expand',
    title: 'Open the project panel',
    body: 'Use this button to see where your agent is working.',
    target: panelButton,
  },
  {
    id: 'context',
    title: 'Your session at a glance',
    body: 'Check the host and folder here. If you use Git, you can also see the branch and changes.',
    target: '[data-slot="project-panel"][aria-hidden="false"]',
  },
  {
    id: 'sidebar',
    title: 'Find your work',
    body: 'Open Workspace for saved plans and documents. The sidebar also has your projects, issues and pull requests.',
    target: places,
  },
] as const

type TourStep = (typeof tourSteps)[number]

function visibleTarget(selector: string) {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    const rect = element.getBoundingClientRect()
    if (rect.width && rect.height && rect.right > 0 && rect.bottom > 0 &&
      rect.left < window.innerWidth && rect.top < window.innerHeight &&
      getComputedStyle(element).visibility !== 'hidden') return element
  }
  return null
}

export function availableTourSteps() {
  return tourSteps.filter(step => {
    if (step.id === 'expand') return visibleTarget(panelButton)
    if (step.id === 'projects' && visibleTarget(places)) return visibleTarget(step.target)
    return true
  })
}

function highlight(step: TourStep, element: HTMLElement, example: boolean): TourRect {
  const rect = element.getBoundingClientRect()
  const padding = step.id === 'prompt' ? 7 : 4
  const left = Math.max(3, rect.left - padding)
  const top = Math.max(3, rect.top - padding)
  const right = Math.min(window.innerWidth - 3, rect.right + padding)
  const bottom = Math.min(window.innerHeight - 3, rect.bottom + padding)
  if (step.id === 'sessions' || step.id === 'complete') {
    const search = visibleTarget('[aria-label="Search sidebar sessions"]')
    const start = step.id === 'sessions' && search ? search.getBoundingClientRect().top - padding : top
    const rows = step.id === 'sessions' && !example ? 156 : 52
    return { left, top: start, width: right - left, height: Math.min(bottom, top + rows) - start }
  }
  return { left, top, width: right - left, height: bottom - top }
}

export function followTourTarget(step: TourStep, update: (rect: TourRect | null, waitingForHost: boolean, example: boolean) => void) {
  const needsList = step.id === 'sessions' || step.id === 'complete'
  let openedDrawer = false
  let target: HTMLElement | null = null
  let frame = 0
  const workspace = document.querySelector<HTMLElement>('.workspace-body') ?? document.body
  const resize = new ResizeObserver(schedule)
  const mounts = new MutationObserver(schedule)

  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure)
  }

  function measure() {
    frame = 0
    if (needsList && isSidebarDrawer(workspace.clientWidth) && !frameChrome.sidebarOpen && frameChrome.toggleSidebar) {
      openedDrawer = true
      frameChrome.toggleSidebar()
      schedule()
      return
    }
    const next = visibleTarget(step.target)
    if (next !== target) {
      if (target) resize.unobserve(target)
      target = next
      if (target) resize.observe(target)
    }
    mounts.disconnect()
    if (!target) mounts.observe(workspace, { childList: true, subtree: true })
    else if (step.id === 'sessions') mounts.observe(target, { childList: true, subtree: true })
    const hostGate = step.id === 'prompt' && !target ? visibleTarget('[data-connect-host]') : null
    const sidebarButton = needsList && !target ? visibleTarget('[aria-label="Expand sidebar"]') : null
    const anchor = target ?? hostGate ?? sidebarButton
    const example = needsList && !!target && (step.id === 'complete' || !target.querySelector('[data-sidebar-row-key]'))
    update(anchor ? highlight(step, anchor, example) : null, !!hostGate, example)
  }

  if (step.id === 'context') frameChrome.previewProjectPanel = true
  resize.observe(workspace)
  window.addEventListener('resize', schedule)
  window.addEventListener('scroll', schedule, true)
  schedule()
  return () => {
    cancelAnimationFrame(frame)
    resize.disconnect()
    mounts.disconnect()
    window.removeEventListener('resize', schedule)
    window.removeEventListener('scroll', schedule, true)
    if (openedDrawer && frameChrome.sidebarOpen && isSidebarDrawer(workspace.clientWidth)) frameChrome.toggleSidebar?.()
    if (step.id === 'context') frameChrome.previewProjectPanel = false
  }
}
