
export const DETAIL_PANEL_MIN_WIDTH = 360

const DETAIL_PANEL_MAX_PERCENT = 70

export const DETAIL_PANEL_WIDTH_KEYS = {
  prs: 'solus.prs.panel-width',
  tasks: 'solus.tasks.panel-width',
  insights: 'solus.insights.panel-width',
  projects: 'solus.projects.panel-width',
  notifications: 'solus.notifications.panel-width',
} as const

export type DetailPanelPage = keyof typeof DETAIL_PANEL_WIDTH_KEYS

const DETAIL_PANEL_DEFAULT_PERCENT = {
  prs: 50,
  tasks: 50,
  insights: 65,
  projects: 50,
  notifications: 50,
} as const satisfies Record<DetailPanelPage, number>

export function canSplitDetailPanel(pageWidth: number): boolean {
  return pageWidth >= DETAIL_PANEL_MIN_WIDTH * 2
}

export function clampDetailPanelWidth(width: number, pageWidth: number): number {
  const max = Math.max(
    DETAIL_PANEL_MIN_WIDTH,
    Math.min(
      Math.floor((pageWidth * DETAIL_PANEL_MAX_PERCENT) / 100),
      pageWidth - DETAIL_PANEL_MIN_WIDTH,
    ),
  )
  return Math.round(Math.min(max, Math.max(DETAIL_PANEL_MIN_WIDTH, width)))
}

export function detailPanelWidth(
  page: DetailPanelPage,
  savedWidth: number | null,
  pageWidth: number,
): number {
  return clampDetailPanelWidth(
    savedWidth ?? Math.floor((pageWidth * DETAIL_PANEL_DEFAULT_PERCENT[page]) / 100),
    pageWidth,
  )
}

export function readSavedDetailPanelWidth(
  page: DetailPanelPage,
  storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage,
): number | null {
  const raw = storage?.getItem(DETAIL_PANEL_WIDTH_KEYS[page])
  const width = raw ? Number(raw) : NaN
  return Number.isFinite(width) && width > 0 ? width : null
}

export function saveDetailPanelWidth(
  page: DetailPanelPage,
  width: number,
  storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage,
): void {
  try {
    storage?.setItem(DETAIL_PANEL_WIDTH_KEYS[page], String(Math.round(width)))
  } catch {
  }
}
