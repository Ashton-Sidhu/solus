<script lang="ts">
  import type { Snippet } from 'svelte'
  import { Check as CheckIcon } from '@lucide/svelte'
  import TranscriptCard from './TranscriptCard.svelte'

  interface Props {
    title: string
    type: string
    target?: string
    resolved?: boolean
    testId: string
    icon: Snippet
    rail?: Snippet
    actions?: Snippet
    actionsOnCardLine?: boolean
    children?: Snippet
  }

  let {
    title,
    type,
    target,
    resolved = false,
    testId,
    icon,
    rail,
    actions,
    actionsOnCardLine = false,
    children,
  }: Props = $props()
</script>

<TranscriptCard
  {title}
  {type}
  {target}
  variant={resolved ? 'quiet' : 'attention'}
  glyphClass={resolved ? 'is-done' : ''}
  data-testid={testId}
  rail={resolved ? undefined : rail}
  {actions}
  {actionsOnCardLine}
  body={resolved || !children ? undefined : cardBody}
>
  {#snippet glyph()}
    {#if resolved}<CheckIcon />{:else}{@render icon()}{/if}
  {/snippet}
</TranscriptCard>

{#snippet cardBody()}
  <div class="flex flex-col gap-2.5">
    {@render children?.()}
  </div>
{/snippet}
