<script lang="ts">
  import {
    ExternalLink as ArrowSquareOutIcon,
    LoaderCircle as CircleNotchIcon,
    Link as LinkIcon,
    Link2 as SessionLinkIcon,
    Unlink as UnlinkIcon,
    Maximize2 as ArrowsOutSimpleIcon,
    Trash2 as TrashIcon,
  } from "@lucide/svelte";
  import type { Issue } from "@solus/contracts/task-types";
  import { PAGE_PILL_ICON_BTN } from "../../../lib/page-chrome";
  import type { TaskSessionLinkControl } from "./lib/task-page-commands";
  import { Button } from "../../ui/button";
  import { PROVIDER_NAMES, taskRef } from "../lib/tasks-api";
  import { SourceLogo, SubPageCrumbLine, SUB_PAGE_CHIP } from "../../ui/list-page";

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
    onClose: () => void;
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
    onClose,
  }: Props = $props();

  const providerName = $derived(PROVIDER_NAMES[task.providerId]);
</script>

{#snippet actions()}
  <button
    type="button"
    class="{SUB_PAGE_CHIP} cursor-pointer transition-colors hover:bg-[var(--wash-1)] hover:text-foreground disabled:pointer-events-none @max-[42rem]:hidden"
    onclick={onRefresh}
    disabled={refreshing}
    title="{task.reference ?? `${providerName} draft`} · click to read it from {providerName} again"
    aria-label="Read the issue from {providerName} again"
  >
    {#if refreshing}
      <CircleNotchIcon size={11} class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
    {:else}
      <SourceLogo source={task.providerId} />
    {/if}
    <span>{refreshing ? "Reading" : providerName}</span>
    <span class="text-xs opacity-70">{taskRef(task)}</span>
  </button>
  {#if sessionLink}
    <button
      type="button"
      class="{SUB_PAGE_CHIP} cursor-pointer transition-colors hover:bg-[var(--wash-1)] hover:text-foreground"
      onclick={sessionLink.run}
      title={sessionLink.label}
      data-testid="task-session-link"
    >
      {#if sessionLink.kind === "unlink"}
        <UnlinkIcon size={11} aria-hidden="true" />
      {:else}
        <SessionLinkIcon size={11} aria-hidden="true" />
      {/if}
      <span>{sessionLink.label}</span>
    </button>
  {/if}
{/snippet}

{#snippet tools()}
  {#if onCopyLink}
    <Button
      variant="ghost"
      size="icon-sm"
      class={PAGE_PILL_ICON_BTN}
      onclick={onCopyLink}
      title="Copy {providerName} link"
      aria-label="Copy the {providerName} link of this issue"
      data-testid="task-copy-link"
    >
      <LinkIcon class="size-4" strokeWidth={1.5} />
    </Button>
  {/if}

  {#if onOpenPage}
    <Button
      variant="ghost"
      size="icon-sm"
      class={PAGE_PILL_ICON_BTN}
      onclick={onOpenPage}
      title="Open issue page"
      aria-label="Open issue page"
    >
      <ArrowsOutSimpleIcon class="size-4" strokeWidth={1.5} />
    </Button>
  {/if}

  {#if onOpenSource}
    <Button
      variant="ghost"
      size="icon-sm"
      class={PAGE_PILL_ICON_BTN}
      onclick={onOpenSource}
      title={`Open in ${providerName}`}
      aria-label={`Open issue in ${providerName}`}
    >
      <ArrowSquareOutIcon class="size-4" strokeWidth={1.5} />
    </Button>
  {/if}

  {#if onDelete}
    <Button
      variant="ghost"
      size="icon-sm"
      class={PAGE_PILL_ICON_BTN}
      onclick={onDelete}
      title="Delete draft"
      aria-label="Delete this draft"
      data-testid="task-delete"
    >
      <TrashIcon class="size-4" strokeWidth={1.5} />
    </Button>
  {/if}
{/snippet}

<SubPageCrumbLine
  page="tasks"
  onOpenPage={onOpenList}
  leaf={taskRef(task)}
  leafTitle={task.reference}
  copyText={task.reference ?? task.id}
  copyTitle={task.reference ? "Copy issue reference" : "Copy issue key"}
  {actions}
  {tools}
  stepper={{ onPrevious: onPrevious ?? null, onNext: onNext ?? null, itemLabel: "task" }}
  {onClose}
  divided={false}
/>
