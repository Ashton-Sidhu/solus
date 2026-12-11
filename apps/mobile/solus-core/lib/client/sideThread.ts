export function resolveMobileSideThreadPresentation(input: {
  readonly inspectorAvailable: boolean
}): 'inspector' | 'full-screen' {
  return input.inspectorAvailable ? 'inspector' : 'full-screen'
}
