<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    variant?: 'inline' | 'standalone' | 'hint' | 'accent' | 'keycap'
    size?: 'sm' | 'md'
    class?: string
    children: Snippet
  }

  let {
    variant = 'inline',
    size = 'sm',
    class: extraClass = '',
    children,
  }: Props = $props()

  const sizeClass = $derived(
    variant === 'keycap' ? (size === 'md' ? 'text-chrome-dense' : 'text-micro') : size === 'md' ? 'text-workspace-chrome' : 'text-chrome-shelf',
  )

  const variantClass = $derived.by(() => {
    if (variant === 'standalone') {
      return 'rounded bg-(--solus-surface-primary) border border-(--solus-tool-border) px-1.5 py-0.5 text-(--solus-text-tertiary)'
    }
    if (variant === 'hint') {
      return 'h-4 min-w-4 rounded bg-(--solus-surface-hover) px-1 text-(--solus-text-tertiary)'
    }
    if (variant === 'keycap') {
      const boxClass = size === 'md' ? 'h-5 min-w-5 rounded-sm px-1.5 text-(--solus-text-secondary)' : 'h-4 min-w-4 rounded-md px-[0.4375rem] text-muted-foreground'
      return `${boxClass} font-mono font-medium tracking-[0.04em] bg-(--wash-2) shadow-[shadow:0_0_0_0.03125rem_color-mix(in_oklch,var(--foreground)_12%,transparent),inset_0_-0.0625rem_0_color-mix(in_oklch,var(--foreground)_9%,transparent)]`
    }
    if (variant === 'accent') {
      return 'h-[0.9375rem] min-w-3.5 rounded-[0.1875rem] bg-[color-mix(in_srgb,var(--solus-accent)_14%,transparent)] px-[0.1875rem] text-(--solus-accent)'
    }
    return 'opacity-45'
  })

</script>

<kbd class="inline-flex shrink-0 items-center justify-center leading-none tabular-nums {sizeClass} {variantClass} {extraClass}">
  {@render children()}
</kbd>
