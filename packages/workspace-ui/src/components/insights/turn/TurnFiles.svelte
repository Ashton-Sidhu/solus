<script lang="ts">
  import type { FileDiffMetadata } from "@pierre/diffs";
  import { diffFilePath, toGitStatusEntries, toTreeDisplayPath } from "../../../lib/diffTreeAdapter";
  import DiffFileTreeColumn from "../../diff/DiffFileTreeColumn.svelte";
  import { mountDiffFileTree } from "../../diff/lib/diff-file-tree";

  let { files, onSelect }: { files: FileDiffMetadata[]; onSelect: (path: string) => void } = $props();

  const fullPaths = $derived(new Map(files.map((file) => [toTreeDisplayPath(diffFilePath(file)), diffFilePath(file)])));

  function mountFileTree(node: HTMLDivElement): { destroy: () => void } {
    return mountDiffFileTree({
      node,
      paths: [...fullPaths.keys()],
      gitStatus: toGitStatusEntries(files),
      files,
      comments: [],
      onSelect: (path) => onSelect(fullPaths.get(path) ?? path),
    });
  }
</script>

<div class="min-h-0 flex-1 px-1.5 pb-2">
  {#key files}
    <DiffFileTreeColumn {mountFileTree} />
  {/key}
</div>
