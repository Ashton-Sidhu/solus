<script lang="ts">
  import HostStateIcon from "./HostStateIcon.svelte";
  import { statusLine, type FleetMachine } from "./lib/fleet-model";

  let { machines }: { machines: FleetMachine[] } = $props();
  const line = $derived(statusLine(machines));
</script>

<p class="flex flex-wrap items-center gap-x-3 gap-y-1">
  <span class="text-[0.8125rem] font-medium whitespace-nowrap text-foreground tabular-nums">{line.online} of {line.total} online</span>
  {#each line.items as item (item.key)}
    <HostStateIcon state={item.state} label={item.label} count={item.count} size={12} />
  {/each}
</p>
