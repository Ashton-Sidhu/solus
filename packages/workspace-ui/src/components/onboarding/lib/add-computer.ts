import type { EnrollmentTicketStateResponse } from '@solus/contracts/uplink'
import type { TimelineStepState } from '../../ui/timeline'

/**
 * "Add a computer" (one-page-onboarding decision 11): the desktop app's short
 * timeline, or one command for a server. Pure, so the page and the tests read
 * the same rules.
 */
export type AddComputerKind = 'desktop' | 'server'

export type DesktopInstallStep = 'download' | 'install' | 'open' | 'link'

export const DESKTOP_INSTALL_STEPS: readonly DesktopInstallStep[] = ['download', 'install', 'open', 'link']

/**
 * Where the desktop timeline is. The page cannot see a download or an install, only
 * the link code: the app reports it opened the code, then the host uses it. So a
 * click on Download ends step 1, the app's report ends steps 2 and 3, and a used code
 * ends them all. A step that waits on the person is open; nothing spins.
 */
export function desktopInstallTimeline(input: {
  hasDownloaded: boolean
  codeState: EnrollmentTicketStateResponse['state'] | null
  mode?: 'link' | 'pair'
}): Array<TimelineStepState & { step: DesktopInstallStep }> {
  if (input.mode === 'pair') {
    const pairSteps = DESKTOP_INSTALL_STEPS.slice(0, 3)
    return pairSteps.map((step, index) => ({
      step,
      number: index + 1,
      status: input.hasDownloaded ? (index === 0 ? 'done' : 'open') : index === 0 ? 'open' : 'next',
      marker: input.hasDownloaded && index === 0 ? 'check' : 'number',
    }))
  }
  const doneCount = input.codeState === 'used' ? 4 : input.codeState === 'opened' ? 3 : input.hasDownloaded ? 1 : 0
  return DESKTOP_INSTALL_STEPS.map((step, index) => ({
    step,
    number: index + 1,
    status: index < doneCount ? 'done' : index === doneCount ? 'open' : 'next',
    marker: index < doneCount ? 'check' : 'number',
  }))
}

/** "The code works until 14:32.": a time on the clock, so nothing on the page counts down. */
export function linkCodeDeadline(expiresAt: number, locale?: string): string {
  return new Date(expiresAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
}
