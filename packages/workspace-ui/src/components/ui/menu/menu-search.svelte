<script lang="ts">
  import { Search as MagnifyingGlassIcon } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import * as Command from "../command";

  interface Props {
    value: string;
    placeholder: string;
    leading?: Snippet;
    trailing?: Snippet;
  }
  let { value = $bindable(), placeholder, leading, trailing }: Props = $props();
</script>

<div
  class="relative flex items-center gap-2 px-3 pb-2 pt-2.5 text-(--solus-text-tertiary) before:pointer-events-none before:absolute before:inset-x-3 before:bottom-0 before:h-px before:bg-(--solus-menu-hairline)"
>
  {#if leading}
    {@render leading()}
  {:else}
    <MagnifyingGlassIcon size={13} class="shrink-0 opacity-70" />
  {/if}
  <Command.Input
    bind:value
    {placeholder}
    class="h-4 flex-1 text-[length:inherit] text-(--solus-text-primary) placeholder:text-(--solus-text-tertiary)"
  />
  {#if trailing}{@render trailing()}{/if}
</div>
