export type EnvironmentView = 'browser' | 'devices' | 'artifacts'

export const ENVIRONMENT_VIEWS: readonly EnvironmentView[] = ['browser', 'devices', 'artifacts']

export const ENVIRONMENT_VIEW_LABELS = { browser: 'Browser', devices: 'Devices', artifacts: 'Threads' } as const satisfies { readonly [view in EnvironmentView]: string }

export interface EnvironmentViewFacts {
  chosen?: EnvironmentView
  sessionShowsDevice: boolean
  artifactCount: number
}

export function environmentViewFor(facts: EnvironmentViewFacts): EnvironmentView {
  if (facts.chosen) return facts.chosen
  if (facts.sessionShowsDevice) return 'devices'
  if (facts.artifactCount > 0) return 'artifacts'
  return 'browser'
}
