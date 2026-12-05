<script lang="ts">
  import { LoaderCircle } from "@lucide/svelte";
  import { Button } from "../ui/button";

  let { loading, capped, onLoad }: {
    loading: boolean;
    capped: boolean;
    onLoad: () => void;
  } = $props();
</script>

<div class="flex justify-center pt-3 pb-5 text-xs text-muted-foreground">
  {#if loading}
    <span class="flex items-center gap-2" role="status">
      <LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      Loading more
    </span>
  {:else if capped}
    <span>Narrow your search to find more pull requests.</span>
  {:else}
    <Button
      type="button"
      variant="ghost"
      size="xs"
      class="h-7 rounded-lg bg-card px-3 text-xs font-medium text-muted-foreground shadow-[shadow:var(--elev-ring)] hover:bg-[var(--wash-1)] hover:text-foreground pointer-coarse:tap-area "
      onclick={onLoad}
    >
      Load more pull requests
    </Button>
  {/if}
</div>
