export interface OneClickStep {
  key: 'add' | 'code' | 'sign-in'
  title: string
  state: 'done' | 'current' | 'next'
}

export interface OneClickProgress {
  hasOpened: boolean
  hasSignedIn: boolean
}

export function oneClickSteps(appName: string, progress: OneClickProgress): OneClickStep[] {
  const steps: Omit<OneClickStep, 'state'>[] = [
    { key: 'add', title: `Add Solus to ${appName}` },
    { key: 'code', title: `Enter the code in ${appName}` },
    { key: 'sign-in', title: `${appName} signs in` },
  ]
  const doneThrough = progress.hasSignedIn ? steps.length - 1 : progress.hasOpened ? 0 : -1
  return steps.map((step, index) => ({
    ...step,
    state: index <= doneThrough ? 'done' : index === doneThrough + 1 ? 'current' : 'next',
  }))
}
