<script lang="ts">
  import { ExternalLink as ArrowSquareOutIcon } from "@lucide/svelte";

  let {
    repo,
    number,
    onOpenPage,
  }: {
    repo: string | null;
    number: number;
    onOpenPage?: () => void;
  } = $props();
</script>

<span class="flex min-w-0 items-center gap-1.5 text-workspace-chrome text-muted-foreground">
  {#if repo}
    <span class="min-w-0 truncate">{repo}</span>
  {/if}
  <button
    type="button"
    class="flex shrink-0 cursor-pointer items-center gap-1 rounded-sm font-medium text-(--solus-art-positive) tabular-nums transition-colors enabled:hover:underline disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)]"
    disabled={!onOpenPage}
    title={onOpenPage ? "Open on the host" : undefined}
    onclick={onOpenPage}
  >
    #{number}
    {#if onOpenPage}
      <ArrowSquareOutIcon size={11} class="opacity-70" aria-hidden="true" />
    {/if}
  </button>
</span>
