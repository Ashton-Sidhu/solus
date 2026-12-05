import type { OutsideAppGuide } from '@solus/contracts/outside-apps'

export type AnotherWayAttachment = 'address' | 'message' | 'code' | null

export interface AnotherWayStep {
  title: string
  hint?: string
  state: 'done' | 'current' | 'next'
  attachment: AnotherWayAttachment
}

export interface AnotherWayProgress {
  copied: 'address' | 'message' | null
  hasSignedIn: boolean
}

function attachmentIndex(steps: readonly string[], attachment: 'address' | 'message'): number {
  const words = attachment === 'message' ? /\b(send|message)\b/i : /\b(paste|address)\b/i
  const found = steps.findIndex((step) => words.test(step))
  return found === -1 ? steps.length - 1 : found
}

export function anotherWaySteps(guide: OutsideAppGuide | null, hasMessage: boolean, progress: AnotherWayProgress): AnotherWayStep[] {
  const appName = guide?.name ?? 'the app'
  const own = guide?.steps.length ? guide.steps : ['Add a remote MCP server with OAuth, and paste the address.']
  const handOff: 'address' | 'message' = hasMessage ? 'message' : 'address'
  const handOffIndex = attachmentIndex(own, handOff)
  const steps: Omit<AnotherWayStep, 'state'>[] = [
    ...own.map((title, index) => {
      const step: Omit<AnotherWayStep, 'state'> = { title, attachment: index === handOffIndex ? handOff : null }
      if (index === handOffIndex && guide?.note) step.hint = guide.note
      return step
    }),
    { title: `Enter the code in ${appName}`, attachment: 'code' as const },
    { title: `${capitalized(appName)} signs in`, attachment: null },
  ]
  const doneThrough = progress.hasSignedIn ? steps.length - 1 : progress.copied === handOff ? handOffIndex : -1
  return steps.map((step, index) => ({
    ...step,
    state: index <= doneThrough ? 'done' : index === doneThrough + 1 ? 'current' : 'next',
  }))
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
