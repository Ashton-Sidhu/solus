<script lang="ts">
  import { ChevronRight as CaretRightIcon, Plus as PlusIcon } from "@lucide/svelte";
  import PrChip, { prCountLabel } from "./PrChip.svelte";
  import GroupStatusGlyph from "./GroupStatusGlyph.svelte";
  import { GROUP_STATUS_LABEL } from "./lib/session-tree";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import type { SidebarFolder } from "./lib/sidebar-project-folders";

  interface Props {
    folder: SidebarFolder;
    prCount: number;
    isDropTarget: boolean;
    onDrag: (event: DragEvent) => void;
    onLeave: () => void;
    onToggle: () => void;
    onNewSession?: () => void;
    onContextMenu: (event: MouseEvent) => void;
  }
  let { folder, prCount, isDropTarget, onDrag, onLeave, onToggle, onNewSession, onContextMenu }: Props = $props();
</script>

<div class="mt-2 first:mt-0">
  <div
    class="group/folder data-drop-target:bg-(--solus-accent)/10 data-drop-target:ring-1 data-drop-target:ring-(--solus-accent) -mx-2 flex h-8 cursor-pointer items-center gap-[0.5625rem] overflow-hidden rounded-lg pr-2 pl-[0.625rem] text-foreground transition-[background] duration-150 hover:bg-[color-mix(in_oklch,var(--foreground)_3.5%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    data-drop-target={isDropTarget || undefined}
    ondragover={onDrag}
    ondrop={onDrag}
    ondragleave={(event) => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) onLeave();
    }}
    role="treeitem"
    tabindex="0"
    aria-selected="false"
    aria-expanded={folder.isOpen}
    aria-label={`${folder.label}, ${folder.count} sessions${prCount ? ", " + prCountLabel(prCount) : ""}${folder.hiddenStatus ? ", " + GROUP_STATUS_LABEL[folder.hiddenStatus] : ""}`}
    title={folder.project?.projectKey}
    data-folder-key={folder.key}
    onclick={onToggle}
    oncontextmenu={onContextMenu}
    onkeydown={(event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onToggle();
    }}
  >
    <ProjectFavicon projectKey={folder.key} class="size-4 shrink-0 pointer-fine:[&_.lucide-icon]:size-[82%]" />
    <span class="min-w-0 flex-1 truncate text-left text-workspace-chrome font-medium">{folder.label}</span>
    <PrChip sessionCount={prCount} />
    {#if folder.hiddenStatus}
      <GroupStatusGlyph status={folder.hiddenStatus} />
    {:else if !folder.isOpen}
      <span class="shrink-0 text-chrome-shelf text-muted-foreground tabular-nums">{folder.count}</span>
    {/if}
    {#if onNewSession}
      <button
        type="button"
        class="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-[background-color,color] duration-150 group-hover/folder:flex group-focus-within/folder:flex hover:bg-[color-mix(in_oklch,var(--foreground)_8%,transparent)] hover:text-foreground focus-visible:flex focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:flex"
        aria-label="New session in {folder.label}"
        title="New session in {folder.label}"
        onclick={(event) => {
          event.stopPropagation();
          onNewSession();
        }}
      >
        <PlusIcon size={14} />
      </button>
    {/if}
    <span class="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
      <CaretRightIcon size={14} class="transition-transform duration-150 {folder.isOpen ? 'rotate-90' : ''}" />
    </span>
  </div>
</div>
