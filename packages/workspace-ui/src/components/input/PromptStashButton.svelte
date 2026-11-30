<script lang="ts">
  import { Bookmark as BookmarkIcon } from "@lucide/svelte";
  import { mergeProps } from "bits-ui";
  import { hosts, serversStore } from "../../contexts";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { Button } from "../ui/button";
  import * as Tooltip from "../ui/tooltip";
  import { openPromptStash, stashedPromptCount } from "./lib/prompt-stash.store.svelte";

  /**
   * The way into the prompt stash from a composer that has no Session actions
   * row: a session draft. It shows only while the stash holds a prompt, and it
   * opens the tray of the composer that `sourceId` names.
   */
  let { sourceId, serverId, focusComposer }: {
    /** The draft (or tab) whose composer opens the tray. */
    sourceId: string;
    /** The host the composer runs on; a guest there has no stash. */
    serverId: string;
    /** Puts focus in the composer's editor. Its pane then owns the stash, and
     *  the arrow keys and Enter pick from the tray at once. */
    focusComposer: () => void;
  } = $props();

  function open() {
    focusComposer();
    openPromptStash(sourceId);
  }

  const count = $derived(stashedPromptCount(serversStore.activeOrganizationId));
  const label = $derived(`Open prompt stash (${count} saved)`);
</script>

{#if count > 0 && !hosts.get(serverId).me.isGuest}
  <Tooltip.Root delayDuration={150} ignoreNonKeyboardFocus>
    <Tooltip.Trigger
      onclick={open}
      aria-haspopup="dialog"
      aria-label={label}
      data-session-action="prompt-stash"
    >
      {#snippet child({ props })}
        <!-- The press does not take focus; `open` gives it to the editor. -->
        <Button
          {...mergeProps(props, { onpointerdown: (event: PointerEvent) => event.preventDefault() })}
          variant="ghost"
          size="sm"
          class="relative size-[1.875rem] shrink-0 rounded-lg px-0 font-normal text-(--solus-text-tertiary) hover:text-(--solus-text-secondary) focus-visible:text-(--solus-text-primary) pointer-coarse:tap-area [&_svg]:size-4!"
        >
          <BookmarkIcon size={16} />
          <span
            class="pointer-events-none absolute top-0.5 right-0.5 h-3 min-w-3 rounded-full bg-[color-mix(in_oklch,var(--foreground)_10%,var(--background))] px-[3px] text-center text-[0.5625rem] leading-3 font-semibold tabular-nums text-(--solus-text-secondary)"
            aria-hidden="true"
          >{count > 9 ? "9+" : count}</span>
        </Button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content sideOffset={8} value={{ label, shortcut: comboHint("global.prompt-stash") }} />
  </Tooltip.Root>
{/if}
