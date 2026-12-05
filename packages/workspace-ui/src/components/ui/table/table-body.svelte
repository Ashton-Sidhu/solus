<script lang="ts">
  import { cn, type WithElementRef } from '@solus/workspace-ui/lib/utils'
  import type { HTMLAttributes } from 'svelte/elements'

  let {
    ref = $bindable(null),
    class: className,
    zebra = false,
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLTableSectionElement>> & {
    zebra?: boolean
  } = $props()
</script>

<tbody
  bind:this={ref}
  data-slot="table-body"
  data-zebra={zebra ? '' : undefined}
  class={cn(
    zebra &&
      '[&>tr]:border-0 [&>tr>td]:bg-none [&>tr:nth-child(even)>td]:bg-(--zebra) [&>tr:hover>td]:shadow-(--hover-wash) [&>tr[data-state=selected]>td]:bg-muted',
    className,
  )}
  {...restProps}
>
  {@render children?.()}
</tbody>
