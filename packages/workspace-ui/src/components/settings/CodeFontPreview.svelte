<script lang="ts">
  /** A real diff card: the same `Diff` renderer, syntax theme, and file header
   *  the conversation and the review pane draw, so the code face and size are
   *  judged where they are read. The changed line keeps `0O` and `1lI`
   *  together, which is where a monospace face earns its keep. The renderer
   *  loads on demand, as it does in the permission card. */
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import DiffFileTypeBadge from "../diff/DiffFileTypeBadge.svelte";
  import { dirName, fileName } from "../diff/lib/diff-file-path";
  import { CODE_PREVIEW } from "./lib/font-preview-samples";
</script>

<div
  class="overflow-hidden rounded-lg border border-border bg-background select-text"
  aria-label="Code font preview"
>
  <div class="flex items-center gap-2 border-b border-(--solus-art-border) px-3 py-2 text-chrome-shelf">
    <DiffFileTypeBadge path={CODE_PREVIEW.path} />
    <span class="min-w-0 flex-1 truncate font-mono">
      <span class="text-(--solus-text-tertiary)">{dirName(CODE_PREVIEW.path)}</span>
      <span class="text-(--solus-text-primary)">{fileName(CODE_PREVIEW.path)}</span>
    </span>
    <span class="shrink-0 tabular-nums text-(--solus-diff-added-text-vivid)">+{CODE_PREVIEW.additions}</span>
    <span class="shrink-0 tabular-nums text-(--solus-diff-removed-text-vivid)">−{CODE_PREVIEW.deletions}</span>
  </div>
  {#await import("../diff/Diff.svelte")}
    <ContentSkeleton label="Loading code font preview" />
  {:then diffModule}
    {@const Diff = diffModule.default}
    <Diff patch={CODE_PREVIEW.patch} collapseNoise={false} />
  {/await}
</div>
