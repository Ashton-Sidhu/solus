export function needsInputSettle(state: {
  hasFocus: boolean
  composing: boolean
  isTouchDevice: boolean
}): boolean {
  if (!state.hasFocus) return false
  return state.composing || state.isTouchDevice
}
