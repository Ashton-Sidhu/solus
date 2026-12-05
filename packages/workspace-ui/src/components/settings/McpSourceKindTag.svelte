<script lang="ts">
  import { Globe, SquareTerminal } from "@lucide/svelte";

  let { kind }: { kind: "url" | "command" } = $props();
</script>

<span data-testid="mcp-source-kind" class="pointer-events-none absolute inset-y-0 right-1.5 flex items-center">
  <span class="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-sans text-chrome-dense text-(--solus-text-secondary)">
    {#if kind === "url"}<Globe size={12} />Server URL{:else}<SquareTerminal size={12} />Command{/if}
  </span>
</span>
