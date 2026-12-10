<script lang="ts">
  import FileIcon from "../ui/file-icon/FileIcon.svelte";
  import { Folder as FolderIcon, FolderGit2 as RepositoryIcon } from "@lucide/svelte";
  import { worktreeDisplayName } from "../../lib/git-context";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import { TouchLongPress } from "../../lib/touch-long-press";

  interface Props {
    id: string;
    name: string;
    selected: boolean;
    isRepo?: boolean;
    isProject?: boolean;
    branch?: string;
    isFile?: boolean;
    onSelect: () => void;
    onOpen: () => void;
    onContextMenu?: (event: MouseEvent) => void;
  }

  let {
    id,
    name,
    selected,
    isRepo = false,
    isProject = false,
    branch,
    isFile = false,
    onSelect,
    onOpen,
    onContextMenu,
  }: Props = $props();

  const longPress = new TouchLongPress((event) => onContextMenu?.(event));
  let pressedByTouch = false;
</script>

<button
  type="button"
  {id}
  class="flex size-full items-center gap-3 overflow-hidden rounded-lg border-0 px-3 text-left
    [transition:background-color_var(--duration-quick)_var(--ease-premium)] motion-reduce:transition-none
    select-none [-webkit-touch-callout:none]
    {selected ? 'bg-[var(--wash-3)]' : 'bg-transparent hover:bg-[var(--wash-1)]'}"
  role="option"
  aria-selected={selected}
  tabindex={-1}
  onmousedown={(event) => event.preventDefault()}
  onclick={() => {
    if (longPress.consumeClick()) return;
    if (pressedByTouch) onOpen();
    else onSelect();
  }}
  ondblclick={() => {
    if (!pressedByTouch) onOpen();
  }}
  oncontextmenu={(event) => {
    if (!onContextMenu) return;
    event.preventDefault();
    event.stopPropagation();
    onContextMenu(event);
  }}
  onpointerdown={(event) => {
    pressedByTouch = event.pointerType === "touch";
    longPress.start(event);
  }}
  onpointerup={() => longPress.cancel()}
  onpointercancel={() => longPress.cancel()}
  onpointermove={() => longPress.cancel()}
>
  {#if isRepo}
    <RepositoryIcon size={18} class="shrink-0 text-sky-600 dark:text-sky-400" />
  {:else if isFile}
    <FileIcon path={name} size={18} class="shrink-0 text-muted-foreground" />
  {:else}
    <FolderIcon size={18} class="shrink-0 text-muted-foreground" />
  {/if}
  <span class="min-w-0 truncate text-workspace-chrome font-medium">{name}</span>
  {#if isProject}
    <span class="shrink-0 text-[0.8125rem] text-muted-foreground @max-[26rem]/picker:hidden">Project</span>
  {/if}
  {#if branch}
    <span class="ml-auto flex min-w-0 max-w-[45%] shrink-0 pl-2 @max-[24rem]/picker:hidden">
      <MiddleTruncate
        value={worktreeDisplayName(branch)}
        showTitle={false}
        title="On branch {worktreeDisplayName(branch)}"
        class="font-mono text-xs text-muted-foreground"
      />
    </span>
  {/if}
</button>
