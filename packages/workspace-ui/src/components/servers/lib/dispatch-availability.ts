export type DispatchAvailability =
  | { canDispatch: true }
  | { canDispatch: false; note: string }

export interface DispatchAvailabilityInput {
  inCheckout: boolean
  repoKey: string | null
  identitiesProbed: boolean
}

export function dispatchAvailability(input: DispatchAvailabilityInput): DispatchAvailability {
  const { inCheckout, repoKey, identitiesProbed } = input
  if (!inCheckout || repoKey || !identitiesProbed) return { canDispatch: true }
  return {
    canDispatch: false,
    note: 'This project has no git remote, so no other host can fetch it. Open a folder there instead.',
  }
}
