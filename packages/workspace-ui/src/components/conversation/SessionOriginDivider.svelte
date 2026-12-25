<script lang="ts">
  import { Blocks as BlocksIcon, Bot as BotIcon } from "@lucide/svelte";
  import type { SessionOrigin } from "@solus/contracts/types";
  import TranscriptDivider from "./TranscriptDivider.svelte";

  let { origin }: { origin: SessionOrigin } = $props();
</script>

{#snippet originGlyph()}
  {#if origin.kind === "service"}<BlocksIcon size={10} />{:else}<BotIcon size={10} />{/if}
{/snippet}

{#snippet originName()}{origin.kind === "service" ? origin.serviceName : origin.hostLabel}{/snippet}

<TranscriptDivider glyph={originGlyph} title={originName} titleClass={origin.kind === "service" ? "font-medium" : ""} testid="session-origin" skipMotion>
  {origin.kind === "service" ? "Started by" : "Started by an agent on"}
</TranscriptDivider>
