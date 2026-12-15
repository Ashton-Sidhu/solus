import type { TourRect } from '@solus/client-core/tour-layout'
import { frameChrome } from '../../layout/frame-chrome.store.svelte'
import { isSidebarDrawer } from '../../layout/lib/workspace-body'

const places = 'nav[aria-label="Places"]'
const sessions = '[data-sidebar-motion-layer]'
const panelButton = '[data-composer-column] [aria-label="Expand project panel"]'

const tourSteps = [
  {
    id: 'prompt',
    title: 'Write your first prompt',
    body: 'Tell the agent what you want to do. For example, “Explain how this project works.” Select Send to start a session.',
    target: '[data-composer-column] [data-composer-surface]',
  },
  {
    id: 'projects',
    title: 'Add a project',
    body: 'Open Projects and select New project. Choose the folders that the agent can work in.',
    target: `${places} [aria-label="Projects"]`,
  },
  {
    id: 'sessions',
    title: 'Return to a session',
    body: 'Open Sessions in the sidebar. Select a conversation to continue it, or use Search to find an older one.',
    target: sessions,
  },
  {
    id: 'complete',
    title: 'Mark a session done',
    body: 'Point to a session and select the check mark, or open its menu and choose Mark Done. Open Completed to find it again.',
    target: sessions,
  },
  {
    id: 'expand',
    title: 'Open the project panel',
    body: 'Select this button at the top of a session to see where the agent is working.',
    target: panelButton,
  },
  {
    id: 'context',
    title: 'Check the session context',
    body: 'The project panel shows the host and working folder for this session. If you use Git, check the branch and changes here.',
    target: '[data-slot="project-panel"][aria-hidden="false"]',
  },
  {
    id: 'sidebar',
    title: 'Find your work in the sidebar',
    body: 'Open Workspace for saved documents and plans. Use the other icons to find projects, automations, pull requests and issues.',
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

function highlight(step: TourStep, element: HTMLElement): TourRect {
  const rect = element.getBoundingClientRect()
  const padding = 5
  const left = Math.max(3, rect.left - padding)
  const top = Math.max(3, rect.top - padding)
  const right = Math.min(window.innerWidth - 3, rect.right + padding)
  const bottom = Math.min(window.innerHeight - 3, rect.bottom + padding)
  if (step.id === 'sessions' || step.id === 'complete') {
    const search = visibleTarget('[aria-label="Search sidebar sessions"]')
    const start = step.id === 'sessions' && search ? search.getBoundingClientRect().top - padding : top
    return { left, top: start, width: right - left, height: Math.min(bottom - start, step.id === 'complete' ? 48 : 220) }
  }
  return { left, top, width: right - left, height: bottom - top }
}

export function followTourTarget(step: TourStep, update: (rect: TourRect | null, waitingForHost: boolean) => void) {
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
    if (target) mounts.disconnect()
    else mounts.observe(workspace, { childList: true, subtree: true })
    const hostGate = step.id === 'prompt' && !target ? visibleTarget('[data-connect-host]') : null
    const sidebarButton = needsList && !target ? visibleTarget('[aria-label="Expand sidebar"]') : null
    const anchor = target ?? hostGate ?? sidebarButton
    update(anchor ? highlight(step, anchor) : null, !!hostGate)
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
