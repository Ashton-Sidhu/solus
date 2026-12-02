<script lang="ts">
  import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
  import Maximize2Icon from "@lucide/svelte/icons/maximize-2";
  import { Button } from "../button/index.js";
  import { toastMessageDialog } from "./toast-message.svelte";
  import { listRows } from "./toast-list";

  /** A toast's description on one line. A click on it or on the button shows
   *  the full text: a long message in the toast message dialog, a cut-off short
   *  one in the toast (the toast service's `onExpand`). With `isList`, each
   *  line is its own row, and past LIST_ROWS rows the last row counts the rest
   *  and opens the full text. With `progress`, a thin bar under the text fills to it. */
  let {
    title,
    text,
    opensDialog,
    progress,
    isList = false,
    onExpand,
  }: { title: string; text: string; opensDialog: boolean; progress?: number; isList?: boolean; onExpand: () => void } = $props();
  const list = $derived(isList ? listRows(text) : null);

  let line = $state<HTMLSpanElement>();
  let isTruncated = $state(false);
  const canExpand = $derived(opensDialog || isTruncated);

  function expand() {
    if (opensDialog) toastMessageDialog.open({ title, text });
    else onExpand();
  }

  // Truncation is a fact of the painted line, so it can only be measured.
  $effect(() => {
    if (line) isTruncated = line.scrollWidth > line.clientWidth;
  });
</script>

{#if list}
  <ul class="flex min-w-0 flex-col">
    {#each list.rows as row, index (index)}
      <li class="truncate" title={row}>{row}</li>
    {/each}
    {#if list.hidden}
      <li>
        <Button variant="link" size="xs" class="h-auto p-0 text-[length:inherit] text-muted-foreground" aria-haspopup="dialog" onclick={() => toastMessageDialog.open({ title, text })}>{list.hidden} more</Button>
      </li>
    {/if}
  </ul>
{:else}
  <div class="flex min-w-0 items-center gap-1">
    <!-- The button is the keyboard way in; the line is the larger pointer target. -->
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
        <!-- Sonner starts a swipe unless the pointer lands on the button itself. -->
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
