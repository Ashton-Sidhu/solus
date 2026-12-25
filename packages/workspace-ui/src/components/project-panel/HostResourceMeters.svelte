<script lang="ts">
  import { diskFreeText, formatResourceBytes, hostResourceMeters, resourceMeterTone } from "@solus/client-core/host-resource-watch";
  import type { HostResources } from "@solus/contracts/host-resources";
  import { hosts, serversStore } from "../../contexts";
  import { Progress } from "../ui/progress";

  let { hostId, active }: { hostId: string; active: boolean } = $props();
  const host = $derived(hosts.get(hostId));
  const ready = $derived(serversStore.readinessFor(hostId).readiness === "ready");
  let visibility = $state(document.visibilityState);
  let sample = $state.raw<HostResources | null>();
  const meters = $derived(sample && hostResourceMeters(sample));
  const load = $derived(active && ready ? host.load : null);
  const pressure = $derived(load?.state === "ready" ? load.value.severeSince : {});

  $effect(() => {
    sample = undefined;
    if (active && ready && visibility === "visible") {
      return host.watchResources((next) => { sample = next; });
    }
  });
</script>

<svelte:document bind:visibilityState={visibility} />

{#snippet row(label: string, meter: { percent: number; value: string } | null, detail: string, severe: boolean)}
  {@const tone = resourceMeterTone(meter?.percent ?? 0, severe)}
  {@const status = severe ? "High resource pressure" : tone === "danger" ? "Near capacity" : tone === "warning" ? "High usage" : ""}
  {@const description = meter ? [meter.value, detail, status].filter(Boolean).join(" · ") : "Unavailable"}
  <div class="col-span-3 grid grid-cols-subgrid items-center" title={description}>
    <span class="text-(--solus-text-secondary)">{label}</span>
    <Progress
      aria-label="{label} used"
      value={meter?.percent ?? 0}
      aria-valuetext={description}
      aria-hidden={!meter}
      class="h-1 bg-(--solus-surface-hover) {tone === "danger"
        ? '[&_[data-slot=progress-indicator]]:bg-(--solus-status-error)'
        : tone === "warning"
          ? '[&_[data-slot=progress-indicator]]:bg-(--solus-warning)'
          : '[&_[data-slot=progress-indicator]]:bg-(--solus-text-tertiary)'}"
    />
    <span class="text-right tabular-nums text-(--solus-text-secondary)">
      {#if meter}
        <span class="@max-[16rem]:hidden">{meter.value}</span>
        <span class="@min-[16rem]:hidden">{meter.percent}%</span>
      {:else}
        —
      {/if}
    </span>
  </div>
{/snippet}

<div class="@container px-1.5 pb-1.5 text-chrome-dense">
  {#if !ready || sample === null}
    <span class="text-(--solus-text-tertiary)">{ready ? "Resources unavailable" : "Host disconnected"}</span>
  {:else}
    <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5">
      {@render row("CPU", meters?.cpu ?? null, sample?.cpuCount === 1 ? "1 core" : `${sample?.cpuCount} cores`, pressure.cpu !== undefined)}
      {@render row("Memory", meters?.memory ?? null, sample ? `${formatResourceBytes(sample.availableMemoryBytes)} available` : "", pressure.memory !== undefined)}
      {@render row("Disk", meters?.disk ?? null, sample?.disk ? `${diskFreeText(sample.disk)} on the Solus data disk` : "", pressure.disk !== undefined)}
    </div>
  {/if}
</div>
