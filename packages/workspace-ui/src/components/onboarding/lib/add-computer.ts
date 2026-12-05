import type { TimelineStepState } from '../../ui/timeline'

export type AddComputerKind = 'desktop' | 'server'
type DesktopInstallStep = 'download' | 'install' | 'open'

const DESKTOP_INSTALL_STEPS: readonly DesktopInstallStep[] = ['download', 'install', 'open']

export function desktopInstallTimeline(hasDownloaded: boolean): Array<TimelineStepState & { step: DesktopInstallStep }> {
  return DESKTOP_INSTALL_STEPS.map((step, index) => ({
    step,
    number: index + 1,
    status: hasDownloaded ? (index === 0 ? 'done' : 'open') : index === 0 ? 'open' : 'next',
    marker: hasDownloaded && index === 0 ? 'check' : 'number',
  }))
}
