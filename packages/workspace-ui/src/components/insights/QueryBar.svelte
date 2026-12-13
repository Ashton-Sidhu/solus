<script lang="ts">
  import type { Snippet } from "svelte";
  import QueryRunButton from "./QueryRunButton.svelte";

  interface Props {
    leading?: Snippet;
    children: Snippet;
    actions: Snippet;
    canRun: boolean;
    running?: boolean;
    multiline?: boolean;
    shortcut?: string;
    onRun: () => void;
  }

  let { leading, children, actions, canRun, running, multiline = false, shortcut, onRun }: Props = $props();
</script>

<section
  class="flex w-full shrink-0 gap-2.5 rounded-xl bg-(--solus-tx-card-bg) p-1.75 shadow-[0_0_0_1px_var(--hairline-strong)] transition-shadow focus-within:shadow-[0_0_0_1px_var(--hairline-strongest),0_0_0_4px_color-mix(in_oklch,var(--primary)_10%,transparent)] {multiline
    ? 'items-start'
    : 'items-center'}"
  aria-label="Query"
>
  {@render leading?.()}
  <div class="min-w-0 flex-1 [--rc-mic-right:-0.25rem]">
    {@render children()}
  </div>
  <div class="flex h-8 shrink-0 items-center gap-0.5 pointer-coarse:h-10">
    {@render actions()}
  </div>
  <QueryRunButton {canRun} {running} {shortcut} {onRun} />
</section>
