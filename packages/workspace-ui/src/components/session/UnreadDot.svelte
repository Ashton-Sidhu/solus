<script lang="ts">
  import { fade } from "svelte/transition";

  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  interface Props {
    size?: number;
  }
  let { size = 13 }: Props = $props();
</script>

<span
  class="flex shrink-0 items-center justify-center text-(--primary)"
  style:width="{size}px"
  style:height="{size}px"
  role="img"
  aria-label="Unread"
  transition:fade={{ duration: reduceMotion ? 0 : 120 }}
>
  <svg viewBox="0 0 16 16" class="size-full" fill="none" aria-hidden="true">
    <circle
      cx="8"
      cy="8"
      r="6"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      pathLength="24"
      stroke-dasharray="1.6 1.4"
    />
  </svg>
</span>
