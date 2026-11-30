/** One step of a cloud app's one-click setup, as the timeline draws it on desktop, web, and mobile. */
export interface OneClickStep {
  key: 'add' | 'code' | 'sign-in'
  title: string
  state: 'done' | 'current' | 'next'
}

/** Where the person is: whether the main button opened the app, and whether the app signed in. */
export interface OneClickProgress {
  hasOpened: boolean
  hasSignedIn: boolean
}

/**
 * A cloud app's one-click setup as a timeline (docs/outside-apps.md): add
 * Solus to the app with the access chosen, enter the code when the app asks,
 * then the app signs in. Only the current step shows its controls, so the code
 * shows once the app is open and asks for it. The sign-in marks every step done.
 */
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
