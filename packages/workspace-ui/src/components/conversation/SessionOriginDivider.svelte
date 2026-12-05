<script lang="ts">
  import { Bot as BotIcon } from "@lucide/svelte";
  import type { SessionStarterFromHost } from "@solus/contracts/types";
  import TranscriptDivider from "./TranscriptDivider.svelte";

  let { origin }: { origin: SessionStarterFromHost } = $props();
</script>

{#snippet originGlyph()}<BotIcon size={10} />{/snippet}

{#snippet originHost()}{origin.hostLabel}{/snippet}

<TranscriptDivider glyph={originGlyph} title={originHost} testid="session-origin" skipMotion>
  Started by an agent on
</TranscriptDivider>
