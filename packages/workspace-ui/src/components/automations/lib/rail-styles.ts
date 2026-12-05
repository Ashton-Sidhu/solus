import { menuRowVariants } from '../../ui/menu/menu-row'




export const ROW =
  'flex min-h-8 items-center justify-between gap-2.5 rounded-lg px-2.5 text-menu text-(--solus-text-secondary) pointer-coarse:min-h-11'
export const ROW_BUTTON =
  menuRowVariants({ stagger: false }) +
  ' w-full border-0 bg-transparent text-left data-open:text-(--solus-text-primary) data-open:shadow-[inset_0_0_0_62rem_var(--solus-menu-hover-ink)] ' +
  'focus-visible:bg-(--solus-accent-light) focus-visible:outline-none'
export const LABEL = 'shrink-0 text-(--solus-text-tertiary)'
export const VALUE = 'min-w-0 truncate'
export const EYEBROW = 'text-menu-heading leading-none font-medium tracking-[0.09em] text-(--solus-text-tertiary) uppercase'

export const RAIL_FIELD =
  '-mr-1.5 h-7 rounded-lg border-0 bg-transparent px-1.5 py-0 text-right text-workspace-chrome max-md:text-workspace-chrome font-normal tabular-nums ' +
  'text-(--solus-text-secondary) transition-colors duration-120 hover:bg-(--solus-menu-hover-ink) ' +
  'focus-visible:bg-muted focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-0 ' +
  'focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_55%,transparent)] ' +
  '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ' +
  '[&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-datetime-edit]:p-0 [.dark_&]:[color-scheme:dark] ' +
  'pointer-coarse:h-10'
