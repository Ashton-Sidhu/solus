<script lang="ts">
  import type { Snippet } from "svelte";
  import { Button } from "../../ui/button";
  import TranscriptCardAction from "../../conversation/TranscriptCardAction.svelte";

  interface Props {
    kind?: "main" | "plain" | "quiet";
    compact?: boolean;
    type?: "button" | "submit";
    disabled?: boolean;
    onclick?: () => void;
    children: Snippet;
  }

  let { kind = "plain", compact = false, type = "button", disabled = false, onclick, children }: Props = $props();
</script>

{#if compact}
  <TranscriptCardAction kind={kind === "main" ? "filled" : kind === "quiet" ? "ghost" : "primary"} {type} {disabled} {onclick}>{@render children()}</TranscriptCardAction>
{:else}
  <Button variant={kind === "main" ? "default" : kind === "quiet" ? "ghost" : "outline"} size="sm" {type} {disabled} {onclick}
    class="pointer-coarse:min-h-11 {kind === 'quiet' ? 'text-muted-foreground' : ''}">{@render children()}</Button>
{/if}
