<script lang="ts">
  import {
    RotateCcw as ArrowCounterClockwiseIcon,
    Minus as MinusIcon,
    Square as SquareIcon,
  } from "@lucide/svelte";
  import TranscriptDivider from "./TranscriptDivider.svelte";
  import { NO_REPLY_LABEL } from "./lib/transient";
  import type { TurnEnd } from "./lib/turns";
  import { presenceStore } from "../../contexts/presence/presence.store.svelte";
  import { actorName } from "../presence/lib/actor-name";
  import SenderLink from "./SenderLink.svelte";

  interface Props {
    end: TurnEnd;
    onRetry?: () => void;
    skipMotion?: boolean;
    serverId?: string;
  }

  let { end, onRetry, skipMotion = false, serverId }: Props = $props();

  const stopper = $derived(end.by && serverId ? actorName(end.by, presenceStore.currentUserId(serverId)) : null);

  const RETRY_LABEL = "Retry";
</script>

{#snippet stopGlyph()}<SquareIcon size={9} />{/snippet}

{#snippet noReplyGlyph()}<MinusIcon size={10} />{/snippet}

{#snippet dividerRetry()}
  <button type="button" class="divider-action" onclick={onRetry}>
    <ArrowCounterClockwiseIcon size={10} />{RETRY_LABEL}
  </button>
{/snippet}

<TranscriptDivider
  glyph={end.kind === "no-reply" ? noReplyGlyph : stopGlyph}
  timestamp={end.timestamp}
  action={onRetry ? dividerRetry : undefined}
  testid="turn-end-{end.kind}"
  {skipMotion}
>
  {#if end.kind === "no-reply"}
    {NO_REPLY_LABEL}
  {:else}
    {#if end.byAgent && !stopper}
      Stopped by <SenderLink sender={end.byAgent} {serverId}>{end.byAgent.title ?? "an agent"}</SenderLink>
    {:else}
      Stopped{stopper ? ` by ${stopper}` : end.cause ? ` ${end.cause}` : ""}
    {/if}
  {/if}
</TranscriptDivider>
