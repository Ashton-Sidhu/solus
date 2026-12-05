
export const DEFERRED_STYLESHEET_ATTRIBUTE = 'data-solus-stylesheet'

export function stylesheetsApplied(page: Pick<Document, 'querySelectorAll'>): Promise<void> {
  const links = [...page.querySelectorAll<HTMLLinkElement>(`link[${DEFERRED_STYLESHEET_ATTRIBUTE}]`)]
  return Promise.all(links.map(stylesheetApplied)).then(() => {})
}

function stylesheetApplied(link: HTMLLinkElement): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (link.rel !== 'stylesheet' || !link.sheet) return
      stop()
      resolve()
    }
    const fail = () => {
      stop()
      resolve()
    }
    const stop = () => {
      link.removeEventListener('load', check)
      link.removeEventListener('error', fail)
    }
    link.addEventListener('load', check)
    link.addEventListener('error', fail)
    check()
  })
}
