<script lang="ts">
  let { loading, busy, error, older = false, load }: {
    loading: boolean;
    busy: boolean;
    error?: string;
    older?: boolean;
    load: () => void;
  } = $props();
</script>

<div class="flex min-h-12 flex-wrap items-center justify-center gap-2 text-workspace-chrome">
  {#if error}<span role="alert">{error}</span>{/if}
  <button type="button" class="cursor-pointer rounded-full border border-(--border) px-3 py-1 disabled:cursor-default"
    disabled={busy} aria-busy={loading} onclick={load}>
    {loading ? 'Loading activity…' : older ? 'Load earlier activity' : 'Load skipped activity'}
  </button>
</div>
