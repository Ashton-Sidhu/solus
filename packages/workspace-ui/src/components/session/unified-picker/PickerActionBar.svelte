<script lang="ts">
  import TaskIcon from "../../ui/TaskIcon.svelte";
  import {
    ChevronDown as CaretDownIcon,
    Ellipsis as MoreIcon,
    ExternalLink as ArrowSquareOutIcon,
  } from "@lucide/svelte";
  import type { Issue } from "@solus/contracts/task-types";
  import type { IssueStatusCategory } from "@solus/contracts/task-sources";
  import { getWorkspaceContext } from "../../../contexts";
  import { toasts } from "../../../lib/toasts";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import TaskStatusGlyph from "../../tasks/TaskStatusGlyph.svelte";
  import { CATEGORY_META, PROVIDER_NAMES, TASK_CATEGORIES } from "../../tasks/lib/tasks-api";

  interface Props {
    task: Issue | null;
    portalTarget: HTMLElement | null;
    primaryLabel: string;
    onPrimary: () => void;
    secondaryLabel?: string;
    onSecondary?: () => void;
    showTaskControls?: boolean;
    onOpenTask: (task: Issue) => void;
    onOpenSource: (task: Issue) => void;
  }
  let {
    task,
    portalTarget,
    primaryLabel,
    onPrimary,
    secondaryLabel,
    onSecondary,
    showTaskControls = true,
    onOpenTask,
    onOpenSource,
  }: Props = $props();

  const session = getWorkspaceContext();

  const menuPortalProps = $derived({ to: portalTarget ?? undefined });

  async function moveTo(task: Issue, category: IssueStatusCategory): Promise<void> {
    try {
      await session.issuesStore.get(task.id).move({ category });
    } catch (error) {
      toasts.error("Couldn't update status", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }
</script>

<div class="flex flex-wrap items-center gap-1.5 max-md:gap-[9px]">
  {#if showTaskControls && task}
    <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="flex h-[30px] cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-workspace-chrome font-medium text-muted-foreground transition-[background-color,color] duration-100 hover:bg-[var(--wash-2)] hover:text-foreground max-md:order-5 max-md:h-11 max-md:bg-[var(--wash-2)] max-md:px-3.5"
          aria-label="Set issue status"
        >
          <TaskStatusGlyph category={task.category} size={13} />
          {task.state.name}
          <CaretDownIcon size={9} class="shrink-0 opacity-60" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="top" align="start" sideOffset={6} class="min-w-40" portalProps={menuPortalProps}>
      {#each TASK_CATEGORIES as category (category)}
        <DropdownMenu.Item onSelect={() => void moveTo(task, category)}>
          <TaskStatusGlyph {category} size={13} />
          {CATEGORY_META[category].label}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Content>
    </DropdownMenu.Root>

    <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="flex size-[26px] cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[background-color,color] duration-100 hover:bg-[var(--wash-2)] hover:text-foreground max-md:order-3 max-md:size-[50px] max-md:rounded-lg max-md:bg-[var(--wash-2)] max-md:text-foreground"
          aria-label="More actions"
        >
          <MoreIcon size={14} class="shrink-0" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="top" align="start" sideOffset={6} class="min-w-40" portalProps={menuPortalProps}>
      <DropdownMenu.Item onSelect={() => onOpenTask(task)}>
        <TaskIcon size={13} class="shrink-0 opacity-70" />
        Open task
      </DropdownMenu.Item>
      {#if task.url}
        <DropdownMenu.Item onSelect={() => onOpenSource(task)}>
          <ArrowSquareOutIcon size={13} class="shrink-0 opacity-70" />
          Open on {PROVIDER_NAMES[task.providerId]}
        </DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}

  <span class="flex-1 max-md:order-4 max-md:h-0 max-md:basis-full" aria-hidden="true"></span>

  {#if secondaryLabel && onSecondary}
    <button
      type="button"
      class="flex h-[30px] cursor-pointer items-center rounded-lg bg-card px-[13px] text-workspace-chrome font-medium text-foreground shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_13%,transparent)] transition-[background-color,scale] duration-150 hover:bg-[var(--wash-2)] active:scale-[0.97] max-md:order-2 max-md:h-[50px] max-md:bg-[var(--wash-2)] max-md:px-4 max-md:shadow-none"
      onclick={onSecondary}
    >{secondaryLabel}</button>
  {/if}
  <button
    type="button"
    class="flex h-[30px] cursor-pointer items-center gap-2 rounded-lg bg-primary pr-[11px] pl-[13px] text-workspace-chrome font-medium text-primary-foreground shadow-[0_1px_2px_rgba(0,0,0,0.18)] transition-[filter,scale] duration-150 hover:brightness-105 active:scale-[0.97] max-md:order-1 max-md:h-[50px] max-md:flex-1 max-md:justify-center max-md:font-semibold"
    onclick={onPrimary}
  >
    {primaryLabel}
    <span class="font-mono text-micro leading-none opacity-80 max-md:hidden" aria-hidden="true">⏎</span>
  </button>
</div>
