<script lang="ts">
  import { runtime } from "../../contexts";
  import { Skeleton } from "../ui/skeleton";

  let { loading, error, onLoad }: { loading: boolean; error?: string; onLoad: () => void } = $props();
</script>

<div class="flex h-12 items-center justify-center">
  {#if loading}
    <div class="flex w-full flex-col gap-2 px-3" role="status" aria-busy="true" aria-label="Loading earlier messages">
      <Skeleton class="h-3 w-3/4" />
      <Skeleton class="h-3 w-1/2" />
    </div>
  {:else if error}
    <div role="alert" class="flex min-w-0 items-center gap-2 text-sm">
      <span class="truncate">{error}</span>
      <button type="button" class="shrink-0 underline" onclick={onLoad}>Retry</button>
    </div>
  {:else if runtime.isTouchDevice}
    <button
      type="button"
      class="flex h-8 cursor-pointer items-center rounded-full border-0 bg-(--card) px-3.5 text-xs font-medium text-(--solus-text-primary) shadow-[shadow:var(--elev-ring)] transition-transform duration-[120ms] active:scale-[0.96] [-webkit-tap-highlight-color:transparent]"
      onclick={onLoad}
    >
      Load earlier turns
    </button>
  {/if}
</div>
