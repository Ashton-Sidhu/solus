import type { TourRect } from '@solus/client-core/tour-layout'
import { frameChrome } from '../../layout/frame-chrome.store.svelte'
import { isSidebarDrawer } from '../../layout/lib/workspace-body'

const places = '[data-slot="session-sidebar"] nav[aria-label="Places"]'
const sessions = '[data-sidebar-motion-layer]'
const panel = '[data-slot="project-panel"][aria-hidden="false"]'

const tourSteps = (inChat: boolean) => [
  {
    id: 'prompt',
    title: inChat ? 'Start a chat' : 'Start with a question',
    body: inChat
      ? 'You can chat without a project. Type a question here and select Send. Try “Help me plan my week.”'
      : 'Type a prompt here and send it to start a session. Try “How does this project work?”',
    target: '[data-composer-column] [data-composer-surface]',
  },
  {
    id: 'projects',
    title: inChat ? 'Add a project later' : 'Add a project',
    body: inChat
      ? 'Select + to attach files. You can also choose Add project from this menu.'
      : 'Select the project name in this row. Choose New project, Open project or Switch to chat.',
    target: inChat ? '[data-composer-column] [data-composer-add-project]' : '[data-composer-column] [data-composer-project-row]',
  },
  {
    id: 'sessions',
    title: 'Find and finish sessions',
    body: 'Each chat is a session. Use Search to find one. Hover over its row and select the check mark to move it to Completed.',
    target: sessions,
  },
  {
    id: 'context',
    title: inChat ? 'Chat details' : 'Your project panel',
    body: inChat
      ? 'The host is the computer that runs your chat.'
      : 'Check the host and working folder here. For Git projects, you can also see the branch and changes.',
    target: `${panel} [data-panel-section="environment"]`,
  },
  {
    id: 'files',
    title: 'Browse project files',
    body: 'Select the project name to browse folders. Open a file to see it beside the conversation.',
    target: `${panel} [data-panel-action="project"]:enabled`,
  },
  {
    id: 'browser',
    title: 'Open the browser',
    body: 'Select Browser to view a page beside your chat. Use the arrow to switch tools.',
    target: `${panel} .split-row:has([data-panel-action="view"]:enabled)`,
  },
  {
    id: 'sidebar',
    title: 'Find your work',
    body: inChat
      ? 'Open Workspace for saved plans and documents. Use Search to find an earlier conversation.'
      : 'Open Workspace for saved plans and documents. The sidebar also has your projects, issues and pull requests.',
    target: places,
  },
  {
    id: 'settings',
    title: 'Settings and Solus Cloud',
    body: 'Open Settings to change your theme or keyboard shortcuts.',
    target: '[data-slot="session-sidebar"] [role="group"][aria-label="Settings and account"]',
  },
] as const

type TourStep = ReturnType<typeof tourSteps>[number]
export interface TourTarget extends TourRect { spaceBelow?: number }

function visibleTarget(selector: string) {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    const rect = element.getBoundingClientRect()
    if (rect.width && rect.height && rect.right > 0 && rect.bottom > 0 &&
      rect.left < window.innerWidth && rect.top < window.innerHeight &&
      getComputedStyle(element).visibility !== 'hidden') return element
  }
  return null
}

export function availableTourSteps(inChat: boolean) {
  return tourSteps(inChat).filter(step => {
    if (step.id === 'files') return !inChat
    if (step.id === 'projects') return visibleTarget(step.target)
    return true
  })
}

export function hasPanelTarget(step: TourStep) {
  return (step.id !== 'files' && step.id !== 'browser') || !!document.querySelector(step.target)
}

function highlight(step: TourStep, element: HTMLElement): TourTarget {
  const rect = element.getBoundingClientRect()
  const padding = step.id === 'prompt' ? 5 : 4
  const left = Math.max(3, rect.left - padding)
  const rowInset = element.hasAttribute('data-composer-project-row') ? parseFloat(getComputedStyle(element).paddingTop) : 0
  const top = Math.max(3, rect.top + rowInset - padding)
  const right = Math.min(window.innerWidth - 3, rect.right + padding)
  const bottom = Math.min(window.innerHeight - 3, rect.bottom + padding)
  if (step.id === 'sessions' && element.matches(sessions)) {
    const search = visibleTarget('[aria-label="Search sidebar sessions"]')
    const start = search ? search.getBoundingClientRect().top - padding : top
    return { left, top: start, width: right - left, height: Math.min(bottom, top + 52) - start }
  }
  const row = step.id === 'prompt' ? element.closest('[data-draft-composer]')?.querySelector('[data-composer-project-row]') : null
  const spaceBelow = row ? Math.max(0, row.getBoundingClientRect().bottom - rect.bottom) : 0
  return { left, top, width: right - left, height: bottom - top, spaceBelow }
}

export function followTourTarget(step: TourStep, update: (rect: TourTarget | null, waitingForHost: boolean) => void) {
  const needsList = step.id === 'sessions' || step.id === 'sidebar' || step.id === 'settings'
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
    const hostGate = step.id === 'prompt' && !target ? visibleTarget('[data-connect-host]') : null
    const sidebarButton = needsList && !target ? visibleTarget('[aria-label="Expand sidebar"]') : null
    const anchor = target ?? hostGate ?? sidebarButton
    update(anchor ? highlight(step, anchor) : null, !!hostGate)
  }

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
  }
}
