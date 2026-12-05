<script lang="ts">
  import type { IntegrationCliSkip } from "@solus/contracts/integration-types";
  import { CLI_SKIP_NOTE, cliSkipLines } from "@solus/client-core/mcp-cli-skips";

  let { skips }: { skips: IntegrationCliSkip[] } = $props();

  const lines = $derived(cliSkipLines(skips));
</script>

<div class="flex flex-col gap-1 py-1.5" data-testid="integration-cli-skips">
  {#each lines as line (line)}
    <p class="break-words text-workspace-chrome text-foreground">{line}</p>
  {/each}
  <p class="text-pretty text-chrome-dense text-(--solus-text-tertiary)">{CLI_SKIP_NOTE}</p>
</div>
