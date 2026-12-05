<script lang="ts">
  import { untrack } from "svelte";
  import { Plus as PlusIcon, X as RemoveIcon } from "@lucide/svelte";
  import { issueSourceKey, issueSourceProvider, type IssueSource } from "@solus/contracts/task-sources";
  import { Button } from "../ui/button";
  import * as Popover from "../ui/popover";
  import { SourceLogo } from "../ui/list-page";
  import TaskSourcePicker from "../tasks/sources/TaskSourcePicker.svelte";
  import { SOURCE_KIND_NAMES, taskSourceLabel } from "../tasks/sources/lib/task-source-setup";

  interface Props {
    boards: IssueSource[];
    isSaving: boolean;
    onSave: (boards: IssueSource[]) => void;
    onCancel: () => void;
  }
  let { boards, isSaving, onSave, onCancel }: Props = $props();

  let held = $state<IssueSource[]>(untrack(() => structuredClone($state.snapshot(boards))));
  let isPicking = $state(false);
</script>

<div class="flex flex-col gap-3">
  {#if held.length === 0}
    <p class="m-0 text-chrome-dense text-muted-foreground">No issue boards. Add the boards that the work of this project comes from.</p>
  {:else}
    <div class="-mx-2 flex flex-col">
      {#each held as board, index (issueSourceKey(board))}
        <div class="group/board flex min-h-10 min-w-0 items-center gap-3 rounded-lg px-2 hover:bg-[var(--wash-1)]">
          <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true"><SourceLogo source={issueSourceProvider(board)} /></span>
          <div class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-workspace-chrome text-foreground">{taskSourceLabel(board)}</span>
            <span class="truncate text-chrome-dense text-muted-foreground">{SOURCE_KIND_NAMES[board.kind]}</span>
          </div>
          <Button variant="ghost" size="icon-sm" class="opacity-0 group-hover/board:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-coarse:size-11" aria-label="Remove {taskSourceLabel(board)}" onclick={() => held.splice(index, 1)}>
            <RemoveIcon size={16} aria-hidden="true" />
          </Button>
        </div>
      {/each}
    </div>
  {/if}

  <div class="flex items-center justify-between gap-2">
    <Popover.Root bind:open={isPicking}>
      <Popover.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11">
            <PlusIcon size={16} aria-hidden="true" />
            Add a board
          </Button>
        {/snippet}
      </Popover.Trigger>
      <Popover.Content
        data-solus-ui
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        class="menu-surface z-[10002] w-[min(24rem,calc(100vw-2rem))] gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome lg:text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0"
      >
        <TaskSourcePicker active={isPicking} heldSources={held} onAdd={(source) => { held.push(source); isPicking = false; }} onLeave={() => (isPicking = false)} />
      </Popover.Content>
    </Popover.Root>
    <div class="flex gap-2">
      <Button variant="ghost" size="sm" class="text-workspace-chrome" onclick={onCancel}>Cancel</Button>
      <Button size="sm" class="text-workspace-chrome" disabled={isSaving} onclick={() => onSave($state.snapshot(held))}>{isSaving ? "Saving…" : "Save"}</Button>
    </div>
  </div>
</div>
