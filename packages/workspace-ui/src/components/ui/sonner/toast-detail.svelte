<script lang="ts">
  import CheckIcon from "@lucide/svelte/icons/check";
  import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
  import XIcon from "@lucide/svelte/icons/x";
  import Maximize2Icon from "@lucide/svelte/icons/maximize-2";
  import { Button } from "../button/index.js";
  import { toastMessageDialog } from "./toast-message.svelte";
  import { listRows } from "./toast-list";
  import type { ToastRow } from "../../../lib/toasts";

  let {
    title,
    text,
    opensDialog,
    progress,
    rows,
    onExpand,
  }: { title: string; text: string; opensDialog: boolean; progress?: number; rows?: ToastRow[]; onExpand: () => void } = $props();
  const list = $derived(rows ? listRows(rows) : null);

  let line = $state<HTMLSpanElement>();
  let isTruncated = $state(false);
  const canExpand = $derived(opensDialog || isTruncated);

  function expand() {
    if (opensDialog) toastMessageDialog.open({ title, text });
    else onExpand();
  }

  $effect(() => {
    if (line) isTruncated = line.scrollWidth > line.clientWidth;
  });
</script>

{#if list}
  <ul class="-mb-1 flex min-w-0 flex-col [[data-sonner-toast]:has(>[data-button])_&]:mb-1">
    {#each list.rows as row, index (index)}
      <li class="flex h-7 min-w-0 items-center gap-3">
        <span class={["min-w-0 max-w-[60%] shrink-0 truncate", row.tone === "done" ? "text-muted-foreground" : "text-popover-foreground"]} title={row.label}>{row.label}</span>
        <span
          class={[
            "ml-auto flex min-w-0 items-center gap-1.5 tabular-nums",
            row.tone === "done" ? "text-(--solus-status-complete)" : row.tone === "failed" ? "text-(--solus-status-error)" : "text-muted-foreground",
          ]}
          title={row.status}
        >
          {#if row.tone === "done"}
            <CheckIcon class="size-3.5 shrink-0" aria-hidden="true" />
          {:else if row.tone === "failed"}
            <XIcon class="size-3.5 shrink-0" aria-hidden="true" />
          {/if}
          <span class="min-w-0 truncate">{row.status}</span>
        </span>
        {#if row.action}
          <Button variant="ghost" size="xs" class="-mr-2 shrink-0 text-[length:inherit]" onclick={row.action.onAction}>{row.action.label}</Button>
        {/if}
      </li>
    {/each}
    {#if list.hidden}
      <li class="flex h-7 items-center">
        <Button variant="link" size="xs" class="h-auto p-0 text-[length:inherit] text-muted-foreground" aria-haspopup="dialog" onclick={() => toastMessageDialog.open({ title, text })}>{list.hidden} more</Button>
      </li>
    {/if}
  </ul>
{:else}
  <div class="flex min-w-0 items-center gap-1">
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <span
      bind:this={line}
      class={["min-w-0 truncate", canExpand && "cursor-pointer"]}
      onclick={canExpand ? expand : undefined}>{text}</span
    >
    {#if canExpand}
      <Button
        variant="ghost"
        size="icon-xs"
        class="-my-1 shrink-0 text-muted-foreground"
        aria-label="Show the full message"
        aria-haspopup={opensDialog ? "dialog" : undefined}
        title="Show the full message"
        onclick={expand}
      >
        {#if opensDialog}
          <Maximize2Icon class="pointer-events-none" />
        {:else}
          <ChevronDownIcon class="pointer-events-none" />
        {/if}
      </Button>
    {/if}
  </div>
{/if}
{#if progress !== undefined}
  <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} class="mt-2 h-1 overflow-hidden rounded-full bg-muted">
    <div class="h-full rounded-full bg-(--solus-status-running) transition-[width] duration-500 ease-out motion-reduce:transition-none" style:width="{progress * 100}%"></div>
  </div>
{/if}
