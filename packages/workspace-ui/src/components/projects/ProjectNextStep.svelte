<script lang="ts">
  import type { Component } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import { ChevronRight as GoIcon } from "@lucide/svelte";

  interface Props extends HTMLButtonAttributes {
    icon: Component<{ size?: number; strokeWidth?: number }>;
    name: string;
    detail: string;
    element?: HTMLButtonElement | null;
  }
  let { icon: StepIcon, name, detail, element = $bindable(null), ...rest }: Props = $props();
</script>

<button
  {...rest}
  bind:this={element}
  type="button"
  class="-mx-2 flex w-[calc(100%+1rem)] min-w-0 cursor-pointer items-center gap-3.5 overflow-hidden rounded-lg border-0 bg-transparent px-2 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--wash-1)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-expanded:bg-[var(--wash-1)] disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
>
  <span class="inline-flex size-9 shrink-0 items-center justify-center rounded-[0.5625rem] bg-[var(--wash-3)] text-(--solus-text-secondary)" aria-hidden="true"><StepIcon size={18} strokeWidth={1.75} /></span>
  <span class="flex min-w-0 flex-1 flex-col">
    <span class="text-workspace-chrome leading-5 font-medium text-foreground">{name}</span>
    <span class="text-[length:calc(var(--text-workspace-chrome)-1px)] leading-[1.125rem] text-pretty text-muted-foreground">{detail}</span>
  </span>
  <GoIcon size={16} class="shrink-0 text-muted-foreground" aria-hidden="true" />
</button>
