<script lang="ts">
  import { ArrowUpRight, X } from "@lucide/svelte";
  import { updatesStore } from "../../contexts/updates/updates.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";

  const version = $derived(updatesStore.manualNoticeVersion);
</script>

{#if version}
  <div
    class="mx-3.5 mb-3 flex shrink-0 items-center gap-1 rounded-lg border border-(--warning)/35 bg-(--warning)/10 text-[color-mix(in_oklch,var(--warning)_45%,var(--foreground))] dark:text-[color-mix(in_oklch,var(--warning)_85%,var(--foreground))]"
    role="status"
  >
    <button
      class="min-w-0 flex-1 rounded-lg px-3 py-2 text-left hover:bg-(--warning)/10 focus-visible:outline-2 focus-visible:outline-ring"
      onclick={() => void updatesStore.download()}
    >
      <span class="block text-workspace-chrome font-medium">Solus {version} is available</span>
      <span class="flex items-center gap-1 text-chrome-dense">
        Update manually <ArrowUpRight class="size-3.5 shrink-0" aria-hidden="true" />
      </span>
    </button>
    <button
      class="mr-1 flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-(--warning)/20 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-11"
      aria-label={`Dismiss Solus ${version} update notice`}
      title="Dismiss this version"
      onclick={() => { updatesStore.dismissManualNotice(); requestInputFocus(); }}
    >
      <X class="size-4" aria-hidden="true" />
    </button>
  </div>
{/if}
