type EnvironmentId = string

type LinkedThreadOpen = 'direct' | 'linked' | 'unavailable'

export function resolveLinkedThreadOpen(input: {
  readonly environmentId: EnvironmentId
  readonly viaEnvironmentId: EnvironmentId
  readonly own: { readonly connected: boolean } | undefined
  readonly linked: boolean
}): LinkedThreadOpen {
  if (input.environmentId === input.viaEnvironmentId) return 'direct'
  if (input.own?.connected === true) return 'direct'
  if (input.linked) return 'linked'
  return input.own === undefined ? 'unavailable' : 'direct'
}
