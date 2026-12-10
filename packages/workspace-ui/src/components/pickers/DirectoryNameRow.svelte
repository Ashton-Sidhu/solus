<script lang="ts">
  import FileIcon from "../ui/file-icon/FileIcon.svelte";
  import { Folder as FolderIcon, FolderGit2 as RepositoryIcon } from "@lucide/svelte";
  import type { DirectoryEntry } from "@solus/contracts/types";
  import { Input } from "../ui/input";

  interface Props {
    id: string;
    entry: DirectoryEntry;
    name: string;
    problem: string | null;
    isBusy: boolean;
    onInput: (name: string) => void;
    onCommit: () => void;
    onCancel: () => void;
  }

  let { id, entry, name, problem, isBusy, onInput, onCommit, onCancel }: Props = $props();

  let inputEl: HTMLInputElement | HTMLTextAreaElement | null = $state(null);

  $effect(() => {
    const input = inputEl;
    if (!input) return;
    const frame = requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
      input.select();
    });
    return () => cancelAnimationFrame(frame);
  });

  function handleKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === "Escape") onCancel();
    else if (event.key === "Enter" || event.key === "Tab") onCommit();
    else return;
    event.preventDefault();
  }
</script>

<div
  {id}
  role="option"
  aria-selected="true"
  tabindex={-1}
  data-directory-name
  class="flex size-full items-center gap-3 rounded-lg bg-[var(--wash-3)] px-3"
>
  {#if entry.isRepo}
    <RepositoryIcon size={18} class="shrink-0 text-sky-600 dark:text-sky-400" />
  {:else if !entry.isDir}
    <FileIcon path={entry.name} size={18} class="shrink-0 text-muted-foreground" />
  {:else}
    <FolderIcon size={18} class="shrink-0 text-muted-foreground" />
  {/if}
  <Input
    bind:ref={inputEl}
    value={name}
    type="text"
    bare
    class="-ml-1.5 h-7 min-w-32 max-w-80 flex-1 rounded-md bg-background px-1.5 text-workspace-chrome font-medium shadow-[0_0_0_0.09375rem_var(--solus-accent)] aria-invalid:shadow-[0_0_0_0.09375rem_var(--solus-status-error)]"
    spellcheck={false}
    autocomplete="off"
    autocapitalize="off"
    dictation={false}
    readonly={isBusy}
    aria-label="Name"
    aria-invalid={!!problem}
    aria-describedby={problem ? `${id}-problem` : undefined}
    oninput={(event) => onInput(event.currentTarget.value)}
    onkeydown={handleKeyDown}
  />
  {#if problem}
    <span id="{id}-problem" role="alert" class="min-w-0 flex-1 text-pretty text-xs leading-4 text-(--solus-status-error)">{problem}</span>
  {/if}
</div>
