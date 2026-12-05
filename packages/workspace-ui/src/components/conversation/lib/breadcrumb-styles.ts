

export const CRUMB_BUTTON =
  'flex h-[1.875rem] cursor-pointer items-center rounded px-[0.46875rem] transition-[background] duration-150 hover:bg-accent'

export const MENU_ROW =
  'flex h-[2.125rem] w-full cursor-pointer items-center gap-[0.5625rem] rounded-md px-[0.5625rem] text-left transition-[background] duration-150 hover:bg-accent'

export const MENU_LABEL = 'min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap'

export const MENU_HEADING =
  'px-[0.5625rem] pt-1.5 pb-2.5 text-chrome-shelf font-medium text-muted-foreground uppercase'

export const MENU_ROW_CLOSABLE = `${MENU_ROW} pr-7 group-hover/row:bg-accent`

export const TASK_MENU_ROW = `${MENU_ROW_CLOSABLE} text-chrome-dense`

export const ROW_STATUS = 'shrink-0 text-xs font-medium whitespace-nowrap'

export const ROW_CLOSE =
  'absolute top-1/2 right-[0.4375rem] flex size-[1.125rem] -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-[opacity,background,color] duration-150 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100'

export const BAND_ACTION =
  'flex size-[1.875rem] shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-[background,color] duration-150 hover:bg-accent hover:text-foreground'

export const BAND_SHARE =
  'no-drag pointer-events-auto inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-background pl-2.5 pr-3 text-xs font-medium text-[color-mix(in_oklch,var(--foreground)_75%,transparent)] shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)] transition-colors hover:bg-[var(--wash-1)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--solus-accent-border) pointer-coarse:tap-area'
