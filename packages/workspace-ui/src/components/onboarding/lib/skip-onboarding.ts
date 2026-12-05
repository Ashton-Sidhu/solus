declare global {
  interface Window {
    __solusBrowserGuest?: boolean
  }
}

export function skipsOnboarding(search: string, page: Pick<Window, '__solusBrowserGuest'>): boolean {
  const params = new URLSearchParams(search)
  if (params.has('skip-onboarding')) return true
  return page.__solusBrowserGuest === true && !params.has('show-onboarding')
}
