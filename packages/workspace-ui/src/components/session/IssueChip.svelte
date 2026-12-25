<script lang="ts">
  import { ChevronDown as ChevronDownIcon } from "@lucide/svelte";
  import type { Issue } from "@solus/contracts/task-types";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import TaskStatusGlyph from "../tasks/TaskStatusGlyph.svelte";
  import { CATEGORY_META } from "../tasks/lib/tasks-api";
  import IssuesMenu from "./IssuesMenu.svelte";
  import type { SidebarLinkedIssue } from "./lib/sidebar-rows";

  interface Props {
    linked: SidebarLinkedIssue;
    issuesOf: () => readonly Issue[];
    onOpen: (taskId: string) => void;
    onUnlink?: (task: Issue) => void;
    onLink?: () => void;
    onCloseAutoFocus?: (event: Event) => void;
    side?: "top" | "bottom";
  }
  let { linked, issuesOf, onOpen, onUnlink, onLink, onCloseAutoFocus, side = "bottom" }: Props = $props();
  let menuOpen = $state(false);

  const count = $derived(linked.others + 1);
  const hasMenu = $derived(count > 1);
  const stateLabel = $derived(CATEGORY_META[linked.category].label);
  const actionLabel = $derived(
    hasMenu
      ? `${count} linked issues, ${stateLabel.toLowerCase()}. Choose one.`
      : `Issue ${linked.badge}: ${linked.title}, ${stateLabel.toLowerCase()}. Open the issue.`,
  );
</script>

<DropdownMenu.Root bind:open={menuOpen}>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <button
        {...props}
        type="button"
        class="relative flex shrink-0 cursor-pointer items-center gap-[0.21875rem] text-xs text-muted-foreground transition-[color,scale] duration-150 before:absolute before:-inset-x-2 before:-inset-y-1 before:content-[''] hover:text-foreground active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label={actionLabel}
        title={actionLabel}
        onkeydown={(event) => event.stopPropagation()}
        onpointerdown={(event) => event.stopPropagation()}
        onclick={(event) => {
          // A click, Enter, or Space: the menu when there are more issues, the
          // one issue otherwise. The trigger's own handlers stay unused, so the
          // menu opens on the click and never on the press before it.
          event.stopPropagation();
          if (hasMenu) menuOpen = !menuOpen;
          else onOpen(linked.taskId);
        }}
        oncontextmenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          menuOpen = true;
        }}
      >
        <TaskStatusGlyph category={linked.category} size={12.5} />
        <span data-chip-label class="max-w-20 truncate tabular-nums">{linked.badge}</span>
        {#if hasMenu}
          <ChevronDownIcon size={11} class="-mr-[0.14rem] shrink-0" aria-hidden="true" />
        {/if}
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content
    {side}
    align="end"
    sideOffset={7}
    {onCloseAutoFocus}
    class="w-[min(20rem,calc(100vw-2rem))] min-w-0 max-h-[min(24rem,var(--bits-dropdown-menu-content-available-height))] overscroll-contain text-workspace-chrome"
  >
    {#if menuOpen}
      <IssuesMenu issues={issuesOf()} onOpen={(task) => onOpen(task.id)} {onUnlink} {onLink} />
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>
