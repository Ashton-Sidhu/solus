export function mcpRowIsOpen(state: { isExpanded: boolean; isSignInRunning: boolean; isClosedByPerson: boolean }): boolean {
  return state.isExpanded || (state.isSignInRunning && !state.isClosedByPerson)
}
