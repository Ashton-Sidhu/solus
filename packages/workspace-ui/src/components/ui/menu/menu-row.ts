import { tv } from '@solus/workspace-ui/lib/tw'

export const menuRowVariants = tv({
  base: 'menu-row flex cursor-default select-none items-center outline-hidden min-h-8 py-1.5 gap-2.5 rounded-lg text-menu text-(--solus-text-secondary) pointer-coarse:min-h-11 pointer-coarse:py-2 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  variants: {
    indicator: {
      none: 'px-2.5',
      trailing: 'pr-8 pl-2.5',
    },
    stagger: {
      true: 'menu-item-stagger',
      false: '',
    },
  },
  defaultVariants: { indicator: 'none', stagger: true },
})
