<script lang="ts" generics="Setting extends HostAccessSetting">
  import type { Snippet } from "svelte";
  import { unchangeableHosts, type HostAccessSetting, type HostAccessValues } from "@solus/client-core/host-access-changes";
  import { bulkHostAccessStore } from "../../contexts";
  import type { BulkHost } from "../../contexts/connections/bulk-host-access.store.svelte";
  import { Button } from "../ui/button";
  import SettingsMixedBadge from "../settings/SettingsMixedBadge.svelte";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import { scopedValue } from "../settings/lib/settings-scope";

  interface Props {
    label: string;
    description: string;
    setting: Setting;
    checkedHosts: BulkHost[];
    targets: BulkHost[];
    describe: (value: HostAccessValues[Setting]) => string;
    mayApply?: (value: HostAccessValues[Setting]) => boolean;
    onApply: (value: HostAccessValues[Setting]) => void;
    control: Snippet<[{ value: HostAccessValues[Setting] | undefined; isMixed: boolean; isDisabled: boolean }]>;
  }

  let { label, description, setting, checkedHosts, targets, describe, mayApply, onApply, control: valueControl }: Props = $props();

  const entries = $derived(bulkHostAccessStore.entriesFor(targets, setting));
  const pending = $derived(bulkHostAccessStore.pending[setting]);
  const shown = $derived(scopedValue(entries.map((entry) => (entry.state === "open" ? entry.value : undefined))));
  const isReading = $derived(entries.some((entry) => entry.state === "reading"));
  const isMixed = $derived(pending === undefined && shown.isMixed);
  const unchangeable = $derived(unchangeableHosts(entries));
  const failures = $derived(bulkHostAccessStore.failuresFor(checkedHosts, setting));
  const isDisabled = $derived(bulkHostAccessStore.isChanging || isReading || shown.value === undefined);
</script>

<SettingsRow {label} {description} testId="bulk-{setting}" bodyVisible={isReading || unchangeable.length > 0 || failures.length > 0}>
  {#snippet labelExtra()}
    {#if isMixed}
      <SettingsMixedBadge
        settingLabel={label}
        placed={entries.map((entry) => ({ place: entry.label, value: entry.state === "open" ? entry.value : undefined }))}
        format={describe}
        heading="The checked hosts have different values"
        disabled={isDisabled}
        {mayApply}
        {onApply}
      />
    {/if}
  {/snippet}
  {#snippet control()}
    {@render valueControl({ value: pending ?? shown.value, isMixed, isDisabled })}
  {/snippet}
  {#snippet body()}
    <div class="flex flex-col gap-1 text-chrome-dense text-pretty text-(--solus-text-secondary)">
      {#if isReading}<p>Reading hosts…</p>{/if}
      {#each unchangeable as line (line)}<p>{line}</p>{/each}
      {#if failures.length > 0}
        <div role="alert" class="mt-1 flex flex-wrap items-start justify-between gap-x-4 gap-y-2 text-(--solus-status-error)">
          <ul class="min-w-48 flex-1 select-text">
            {#each failures as failure (failure.hostId)}
              <li>Could not change {failure.label}: {failure.message}</li>
            {/each}
          </ul>
          <Button variant="outline" size="sm" class="shrink-0 text-foreground pointer-coarse:min-h-11" disabled={bulkHostAccessStore.isChanging} onclick={() => void bulkHostAccessStore.retry(targets, setting)}>Try again</Button>
        </div>
      {/if}
    </div>
  {/snippet}
</SettingsRow>
