<script lang="ts">
  import {
    ExternalLink as ArrowSquareOutIcon,
    Maximize2 as ArrowsOutSimpleIcon,
    ChevronLeft as CaretLeftIcon,
    LoaderCircle as CircleNotchIcon,
    MoreHorizontal as DotsIcon,
    Link as LinkIcon,
    Link2 as SessionLinkIcon,
    Unlink as UnlinkIcon,
    Trash2 as TrashIcon,
  } from "@lucide/svelte";
  import type { Issue } from "@solus/contracts/task-types";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import { PROVIDER_NAMES, taskRef } from "../lib/tasks-api";
  import type { TaskSessionLinkControl } from "./lib/task-page-commands";

  interface Props {
    task: Issue;
    refreshing: boolean;
    onRefresh: () => void;
    onPrevious?: (() => void) | null;
    onNext?: (() => void) | null;
    onOpenSource?: (() => void) | null;
    onOpenPage?: () => void;
    onCopyLink?: (() => void) | null;
    onDelete?: (() => void) | null;
    sessionLink?: TaskSessionLinkControl | null;
    onOpenList: () => void;
  }

  let {
    task,
    refreshing,
    onRefresh,
    onPrevious,
    onNext,
    onOpenSource,
    onOpenPage,
    onCopyLink = null,
    onDelete = null,
    sessionLink = null,
    onOpenList,
  }: Props = $props();

  const providerName = $derived(PROVIDER_NAMES[task.providerId]);
</script>

<div
  class="flex h-14 shrink-0 items-center gap-1 px-2 text-workspace-chrome"
>
  <button
    type="button"
    class="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground active:bg-[var(--wash-2)] [-webkit-tap-highlight-color:transparent]"
    onclick={onOpenList}
    aria-label="Back to issues"
  >
    <CaretLeftIcon size={19} />
  </button>

  <div class="flex min-w-0 flex-1 flex-col items-center gap-px">
    <span class="font-mono font-semibold tracking-[-0.004em]">
      {taskRef(task)}
    </span>
    <span class="max-w-full truncate text-xs text-muted-foreground">
      {providerName} · Issues
    </span>
  </div>

  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground active:bg-[var(--wash-2)] [-webkit-tap-highlight-color:transparent]"
          aria-label="Issue actions"
        >
          <DotsIcon size={19} />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" sideOffset={4} class="min-w-52">
      <DropdownMenu.Label>
        {providerName} · {taskRef(task)}
      </DropdownMenu.Label>
      <DropdownMenu.Item disabled={refreshing} onSelect={onRefresh}>
        <CircleNotchIcon
          size={14}
          class={refreshing ? "animate-spin motion-reduce:animate-none" : ""}
        />
        <span class="flex-1 text-left"
          >{refreshing ? "Reading…" : `Read from ${providerName} again`}</span
        >
      </DropdownMenu.Item>
      {#if onOpenSource}
        <DropdownMenu.Item onSelect={() => onOpenSource?.()}>
          <ArrowSquareOutIcon size={14} />
          <span class="flex-1 text-left">Open in {providerName}</span>
        </DropdownMenu.Item>
      {/if}
      {#if onOpenPage}
        <DropdownMenu.Item onSelect={() => onOpenPage?.()}>
          <ArrowsOutSimpleIcon size={14} />
          <span class="flex-1 text-left">Open issue page</span>
        </DropdownMenu.Item>
      {/if}
      {#if onCopyLink}
        <DropdownMenu.Item onSelect={() => onCopyLink?.()} data-testid="task-copy-link">
          <LinkIcon size={14} />
          <span class="flex-1 text-left">Copy {providerName} link</span>
        </DropdownMenu.Item>
      {/if}
      {#if sessionLink}
        <DropdownMenu.Item onSelect={sessionLink.run} data-testid="task-session-link">
          {#if sessionLink.kind === "unlink"}<UnlinkIcon size={14} />{:else}<SessionLinkIcon size={14} />{/if}
          <span class="flex-1 text-left">{sessionLink.label}</span>
        </DropdownMenu.Item>
      {/if}
      {#if onDelete}
        <DropdownMenu.Item variant="destructive" onSelect={() => onDelete?.()} data-testid="task-delete">
          <TrashIcon size={14} />
          <span class="flex-1 text-left">Delete draft</span>
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Separator />
      <DropdownMenu.Item disabled={!onPrevious} onSelect={() => onPrevious?.()}>
        <span class="flex-1 text-left">Previous issue</span>
      </DropdownMenu.Item>
      <DropdownMenu.Item disabled={!onNext} onSelect={() => onNext?.()}>
        <span class="flex-1 text-left">Next issue</span>
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
</div>
