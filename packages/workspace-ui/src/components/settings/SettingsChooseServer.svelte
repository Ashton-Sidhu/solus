<script lang="ts">
  import { Button } from "../ui/button";
  import { settingsHost } from "./lib/settings-host.svelte";

  let { hosts, message }: { hosts: { serverId: string; label: string }[]; message: string } = $props();
</script>

<div class="flex flex-col gap-3 rounded-lg border border-border/50 p-4">
  <p class="text-sm text-muted-foreground">{message}</p>
  <div class="flex flex-wrap gap-2">
    {#each hosts as host (host.serverId)}
      <Button size="sm" variant="outline" class="pointer-coarse:min-h-11" onclick={() => settingsHost.pick(host.serverId)}>{host.label}</Button>
    {/each}
  </div>
</div>
