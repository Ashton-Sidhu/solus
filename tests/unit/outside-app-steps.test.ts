import { describe, expect, test } from 'bun:test'
import { oneClickSteps } from '@solus/client-core/outside-app-steps'

// WHY: docs/outside-apps.md. The one-click setup showed the access, the main
// button, the code card, and the waiting line at once, and a person could not
// tell what to do first. It is now one timeline, and only the current step
// shows its controls: the code shows only after the app was opened, because
// the app asks for it then.

describe('one-click setup as a timeline', () => {
  test('before the app opens, only the add step is current', () => {
    const steps = oneClickSteps('Poke', { hasOpened: false, hasSignedIn: false })
    expect(steps.map((step) => [step.key, step.title, step.state])).toEqual([
      ['add', 'Add Solus to Poke', 'current'],
      ['code', 'Enter the code in Poke', 'next'],
      ['sign-in', 'Poke signs in', 'next'],
    ])
  })

  test('opening the app moves the timeline to the code', () => {
    const steps = oneClickSteps('Poke', { hasOpened: true, hasSignedIn: false })
    expect(steps.map((step) => step.state)).toEqual(['done', 'current', 'next'])
  })

  test('the sign-in marks every step done, even when the app was opened from somewhere else', () => {
    const steps = oneClickSteps('Poke', { hasOpened: false, hasSignedIn: true })
    expect(steps.every((step) => step.state === 'done')).toBe(true)
  })
})
