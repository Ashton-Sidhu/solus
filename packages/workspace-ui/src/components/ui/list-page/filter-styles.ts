
export const FILTER_SEARCH_FIELD =
  'flex h-7 min-w-0 flex-1 items-center gap-2 rounded-lg px-[9px] text-workspace-chrome shadow-[0_0_0_.5px_color-mix(in_oklch,var(--foreground)_13%,transparent)] focus-within:shadow-[0_0_0_.5px_color-mix(in_oklch,var(--primary)_45%,transparent)] @max-[30rem]/pane:h-11! @max-[30rem]/pane:flex-none @max-[30rem]/pane:gap-[9px] @max-[30rem]/pane:bg-card @max-[30rem]/pane:px-3 @max-[30rem]/pane:text-base! @max-[30rem]/pane:shadow-[shadow:var(--elev-ring)]'

export const FILTER_SEARCH_ICON =
  'shrink-0 text-muted-foreground opacity-70 @max-[30rem]/pane:size-4 @max-[30rem]/pane:opacity-100'

export const FILTER_SEARCH_INPUT =
  'w-full min-w-0 border-0 bg-transparent caret-[var(--primary)] outline-none placeholder:text-muted-foreground'

export const FILTER_SEARCH_KEYCAP =
  'shrink-0 rounded-md bg-[var(--wash-2)] px-[7px] py-[3px] text-muted-foreground shadow-[0_0_0_.5px_color-mix(in_oklch,var(--foreground)_12%,transparent),inset_0_-1px_0_color-mix(in_oklch,var(--foreground)_9%,transparent)] @max-[30rem]/pane:hidden'

export const FILTER_CHIP_UNROUNDED =
  'flex h-7 shrink-0 cursor-pointer items-center gap-1.5 border-0 px-2.5 transition-colors duration-150 @max-[30rem]/pane:h-8! @max-[30rem]/pane:min-h-0! @max-[30rem]/pane:px-[13px]! [-webkit-tap-highlight-color:transparent]'

export const FILTER_CHIP = `${FILTER_CHIP_UNROUNDED} rounded-lg @max-[30rem]/pane:rounded-full`

export const FILTER_CHIP_ON =
  'bg-[color-mix(in_oklch,var(--primary)_13%,transparent)] text-[color:color-mix(in_oklch,var(--primary)_82%,var(--foreground))]'

export const FILTER_CHIP_OFF =
  'bg-transparent text-[color:var(--muted-foreground)] shadow-[inset_0_0_0_.5px_color-mix(in_oklch,var(--foreground)_13%,transparent)]'

export const FILTER_CHIP_COUNT = 'text-xs tabular-nums opacity-60'

export const FILTER_CHIP_ROW =
  'contents @max-[30rem]/pane:flex @max-[30rem]/pane:min-w-0 @max-[30rem]/pane:items-center @max-[30rem]/pane:gap-[7px] @max-[30rem]/pane:overflow-x-auto @max-[30rem]/pane:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] @max-[30rem]/pane:[scrollbar-width:none] @max-[30rem]/pane:[&::-webkit-scrollbar]:hidden'

export const FILTER_SORT_CHIP = `${FILTER_CHIP} ${FILTER_CHIP_OFF} font-normal hover:bg-[var(--wash-2)] hover:text-foreground`
