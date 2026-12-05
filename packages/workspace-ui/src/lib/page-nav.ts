
export type NavPage = 'folio' | 'automations' | 'insights' | 'prs' | 'tasks' | 'notifications' | 'projects'

export interface NavPageSpec {
  id: NavPage
  label: string
}

export const NAV_PAGES: readonly NavPageSpec[] = [
  { id: 'folio', label: 'Workspace' },
  { id: 'automations', label: 'Automations' },
  { id: 'insights', label: 'Insights' },
  { id: 'prs', label: 'Pull requests' },
  { id: 'tasks', label: 'Issues' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'projects', label: 'Projects' },
]

export function navPageSpec(page: NavPage): NavPageSpec {
  return NAV_PAGES.find((spec) => spec.id === page) ?? NAV_PAGES[0]
}
