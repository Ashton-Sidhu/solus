<script lang="ts">
  import { HardDrive as DesktopTowerIcon } from "@lucide/svelte";
  import HostOperatingSystemIcon from "./HostOperatingSystemIcon.svelte";
  import type { HostRow } from "./lib/host-row";

  let { row, wrap = false }: { row: HostRow; wrap?: boolean } = $props();
</script>

{#if row.icon}
  {@const Icon = row.icon}
  <Icon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
{:else if row.affinity}
  {@const HostIcon = row.affinity.icon}
  <HostIcon size={14} class="shrink-0 {row.affinity.className}" />
{:else if row.os || row.cloud}
  <HostOperatingSystemIcon os={row.os} cloud={row.cloud} size={14} class="shrink-0 text-(--solus-text-tertiary)" />
{:else}
  <DesktopTowerIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
{/if}
{#if row.detail}
  <span class="flex min-w-0 flex-1 flex-col">
    <span class="truncate">{row.label}</span>
    <span class="truncate text-xs text-muted-foreground">{row.detail}</span>
  </span>
{:else}
  <span class="min-w-0 flex-1 {wrap ? 'whitespace-normal break-words' : 'truncate'}">{row.label}</span>
{/if}
{#if row.reason}
  <span class="shrink-0 text-chrome-dense text-(--solus-text-tertiary)">{row.reason}</span>
{/if}
{#each row.marks ?? [] as organization (organization.organizationId)}
  <span
    title={organization.name}
    aria-label={organization.name}
    class="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-(--solus-surface-hover) text-[10px] font-medium leading-none text-(--solus-text-secondary)"
    >{organization.initial}</span
  >
{/each}
