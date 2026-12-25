<script lang="ts">
  import { Copy as CopyIcon, Check as CheckIcon } from "@lucide/svelte";
  import { runtime } from "../../contexts";
  import { railTimeLines, formatRailTitle } from "./lib/hover-rail";
  import { messageTimestampClock } from "../../lib/shared-clock";
  import { conversationIsVisible } from "./lib/conversation-visibility";

  interface Props {
    timestamp?: number;
    text: string;
    side?: "left" | "right";
    onCopy?: () => Promise<void>;
  }
  let { timestamp, text, side = "left", onCopy }: Props = $props();

  let copied = $state(false);
  let now = $state(Date.now());

  const onScreen = conversationIsVisible();
  $effect(() => {
    if (!timestamp || !onScreen()) return;
    return messageTimestampClock.subscribe((value) => { now = value; });
  });

  const timeLines = $derived(timestamp ? railTimeLines(timestamp, now) : []);
  const title = $derived(timestamp ? formatRailTitle(timestamp) : "");

  async function copy() {
    try {
      if (onCopy) await onCopy();
      else await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1200);
    } catch {}
  }
</script>

<div
  class="hover-rail flex flex-col {side === 'right' ? 'items-start' : 'items-end'}"
  class:is-right={side === "right"}
  class:is-touch={runtime.isTouchDevice}
  {title}
>
  {#if timeLines.length > 0}
    <span
      class="hover-rail-time text-conversation-gutter {side === 'right' ? 'text-left' : 'text-right'}"
    >
      {#each timeLines as line, i (i)}{#if i > 0}{" "}{/if}<span class="whitespace-nowrap">{line}</span>{/each}
    </span>
  {/if}
  {#if text || onCopy}
    <button
      type="button"
      class="hover-rail-copy"
      class:is-copied={copied}
      onclick={copy}
      aria-label={copied ? "Copied" : "Copy message"}
    >
      {#if copied}
        <CheckIcon size={11} weight="bold" />
      {:else}
        <CopyIcon size={12} />
      {/if}
    </button>
  {/if}
</div>

<style>
  .hover-rail {
    position: absolute;
    right: 100%;
    bottom: 0.375rem;
    margin-right: calc(0.625rem + var(--hover-rail-clear, 0rem));
    width: max-content;
    min-width: min-content;
    max-width: calc(var(--transcript-gutter, 3rem) - 0.875rem - var(--hover-rail-indent, 0rem));
    gap: 0.25rem;
    opacity: 0;
    transition: opacity 120ms ease-out 40ms;
  }

  :global(.cv-rail-host:has(.artifact-frame.is-wide)) .hover-rail {
    margin-right: calc(0.625rem + var(--hover-rail-clear, 0rem) + var(--wide-render-room, 0px));
    max-width: calc(var(--transcript-gutter, 3rem) - var(--wide-render-room, 0px) - 0.625rem - 3rem);
  }

  .hover-rail.is-right {
    right: auto;
    left: 100%;
    margin-right: 0;
    margin-left: 0.625rem;
  }

  :global(.cv-rail-host:hover) .hover-rail,
  :global(.cv-rail-host:focus-within) .hover-rail {
    opacity: 1;
    transition: opacity 90ms ease-out;
  }

  .hover-rail.is-touch {
    opacity: 0.45;
  }

  .hover-rail-time {
    color: var(--muted-foreground);
    opacity: 0.55;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
    user-select: none;
  }

  .hover-rail-copy {
    display: inline-flex;
    width: 1.375rem;
    height: 1.375rem;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 0.375rem;
    background: transparent;
    color: var(--muted-foreground);
    opacity: 0.6;
    cursor: pointer;
    transition:
      background var(--duration-quick) var(--ease-premium),
      color var(--duration-quick) var(--ease-premium);
  }
  .hover-rail-copy:hover {
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    opacity: 1;
  }
  .hover-rail-copy:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border-medium);
    outline-offset: 0.0625rem;
    opacity: 1;
  }
  .hover-rail-copy.is-copied {
    background: color-mix(in oklch, var(--chart-3) 14%, transparent);
    color: color-mix(in oklch, var(--chart-3) 62%, var(--foreground));
    opacity: 1;
  }

  /* Full width leaves only the transcript padding. Keep the time on hover. */
  :global(:root[data-conversation-width="full"]) .hover-rail {
    margin-inline: 0;
  }
  :global(:root[data-conversation-width="full"]) .hover-rail-time {
    display: none;
  }
  :global(:root[data-conversation-width="full"]) .hover-rail-copy {
    width: 1rem;
  }
</style>
