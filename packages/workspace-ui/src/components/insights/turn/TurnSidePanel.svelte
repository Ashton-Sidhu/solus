<script lang="ts">
  import type { FileDiffMetadata } from "@pierre/diffs";
  import { X as CloseIcon } from "@lucide/svelte";
  import { Button } from "../../ui/button";
  import type { TurnAttributeRows } from "../lib/attribute-rows";
  import type { TurnStep } from "../lib/turn-steps";
  import StepAttributes from "./StepAttributes.svelte";
  import TurnAttributes from "./TurnAttributes.svelte";
  import TurnFiles from "./TurnFiles.svelte";

  interface Props {
    attributes: TurnAttributeRows;
    step: TurnStep | null;
    files: FileDiffMetadata[];
    isOverlay: boolean;
    onCloseStep: () => void;
    onClose: () => void;
    onOpenTask: (taskId: string) => void;
    onOpenFile: (path: string) => void;
  }

  let { attributes, step, files, isOverlay, onCloseStep, onClose, onOpenTask, onOpenFile }: Props = $props();

  let filesTab = $state<"files" | "attributes">("files");
</script>

{#snippet panelTab(id: "files" | "attributes", label: string, count: number)}
  <button
    type="button"
    role="tab"
    aria-selected={filesTab === id}
    class="flex h-8 cursor-pointer items-center gap-1.5 text-workspace-chrome transition-colors {filesTab === id ? 'font-semibold' : 'text-muted-foreground hover:text-foreground'}"
    onclick={() => (filesTab = id)}
  >
    {label}
    <span class="text-insights-chrome font-normal tabular-nums text-muted-foreground">{count}</span>
  </button>
{/snippet}

<aside
  class="no-drag flex shrink-0 p-2 {isOverlay ? 'absolute inset-y-0 right-0 z-20 w-[min(24.5rem,100%)]' : 'w-98'}"
  aria-label="Details of the turn"
>
  <div
    class="flex min-h-0 w-full flex-col overflow-hidden rounded-2xl border border-[color-mix(in_oklch,var(--foreground)_12%,transparent)] bg-(--solus-tx-card-bg) pt-2.5 shadow-[shadow:0_1px_2px_color-mix(in_oklch,var(--foreground)_4%,transparent),0_12px_32px_-12px_color-mix(in_oklch,var(--foreground)_16%,transparent)] dark:shadow-none"
  >
    {#if isOverlay && !step}
      <Button variant="ghost" size="icon" class="absolute top-4.5 right-12 size-7 rounded-md text-muted-foreground pointer-coarse:tap-area" aria-label="Hide the side panel" onclick={onClose}>
        <CloseIcon size={14} strokeWidth={1.75} aria-hidden="true" />
      </Button>
    {/if}
    {#if step}
      <StepAttributes {step} onClose={onCloseStep} />
    {:else if files.length > 0}
      <div class="flex shrink-0 items-center gap-5 px-5" role="tablist" aria-label="Side panel">
        {@render panelTab("files", "Files", files.length)}
        {@render panelTab("attributes", "Attributes", attributes.count)}
      </div>
      {#if filesTab === "files"}
        <TurnFiles {files} onSelect={onOpenFile} />
      {:else}
        <TurnAttributes {attributes} {onOpenTask} hasHeader={false} />
      {/if}
    {:else}
      <TurnAttributes {attributes} {onOpenTask} />
    {/if}
  </div>
</aside>
