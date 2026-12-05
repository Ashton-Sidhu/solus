<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements'
  import { cn } from '../../../lib/utils'
  import { splitForMiddleTruncate } from './middle-truncate'

  interface Props extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
    value: string
    tail?: number
    showTitle?: boolean
  }

  let { value, tail, showTitle = true, class: extraClass = '', ...rest }: Props = $props()

  const split = $derived(splitForMiddleTruncate(value, tail))
</script>

<span
  title={showTitle ? value : undefined}
  class={cn('inline-flex min-w-0 max-w-full overflow-hidden whitespace-nowrap', extraClass)}
  {...rest}
>
  {#if split}
    <span class="min-w-0 truncate">{split.head}</span><span class="shrink-0">{split.tail}</span>
  {:else}
    <span class="min-w-0 truncate">{value}</span>
  {/if}
</span>
