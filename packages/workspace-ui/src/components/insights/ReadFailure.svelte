<script lang="ts">
  let { message, onRetry }: { message: string; onRetry: () => void } = $props();
</script>

<div
  class="flex shrink-0 items-center gap-3 rounded-lg bg-[color-mix(in_oklch,var(--failure)_8%,transparent)] px-3 py-2 text-insights-table leading-relaxed"
  role="alert"
>
  <p class="min-w-0 flex-1 text-(--failure)">{message}</p>
  <button
    type="button"
    class="shrink-0 cursor-pointer rounded-md px-2 py-0.5 font-medium outline-none hover:bg-[var(--wash-2)] focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:tap-area"
    onclick={onRetry}>Try again</button
  >
</div>
