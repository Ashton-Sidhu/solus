<script lang="ts">
  import type { Snippet } from "svelte";
  import { cn } from "../../lib/utils";

  interface Props {
    floating?: boolean;
    children: Snippet;
  }

  let { floating = false, children }: Props = $props();

  let focused = $state(false);
</script>

<div
  data-slot="composer"
  data-composer-surface
  data-session-drop-area
  class={cn(
    "@container/composer overflow-hidden rounded-2xl bg-(--solus-input-pill-bg) px-3 pb-3 transition-[box-shadow] duration-[180ms] has-[[data-session-drop-target]]:outline-1 has-[[data-session-drop-target]]:outline-dashed has-[[data-session-drop-target]]:outline-primary/50",
    floating
      ? "shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border),0_8px_32px_color-mix(in_oklch,var(--foreground)_12%,transparent)]"
      : focused
        ? "shadow-[shadow:0_0_0_0.0625rem_color-mix(in_oklch,var(--solus-accent)_34%,transparent),0_0_0_0.25rem_color-mix(in_oklch,var(--solus-accent)_9%,transparent)]"
        : "shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border),0_12px_28px_-18px_rgb(0_0_0/40%)] dark:shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border)]",
    "[[data-composer-stash-drawer]+&]:shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border)]",
  )}
  onfocusin={() => (focused = true)}
  onfocusout={() => (focused = false)}
>
  {@render children()}
</div>
