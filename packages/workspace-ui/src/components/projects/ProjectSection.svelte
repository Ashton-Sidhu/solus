<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    label: string;
    trailing?: Snippet;
    children?: Snippet;
  }
  let { label, trailing, children }: Props = $props();

  const headingId = $props.id();
</script>

<section class="flex min-w-0 flex-col gap-0.5" aria-labelledby={headingId}>
  <div class="flex min-h-8 min-w-0 items-center gap-2">
    <h2 id={headingId} class="m-0 min-w-0 flex-1 truncate text-[length:calc(var(--text-workspace-chrome)-1px)] font-normal text-muted-foreground">{label}</h2>
    {#if trailing}{@render trailing()}{/if}
  </div>
  {#if children}{@render children()}{/if}
</section>
