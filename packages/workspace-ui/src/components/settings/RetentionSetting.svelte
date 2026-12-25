<script lang="ts">
  import { Input } from "../ui/input";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsMixedBadge from "./SettingsMixedBadge.svelte";
  import { scopedValue } from "./lib/settings-scope";
  import type { ManagedSettingNote } from "./policy/lib/managed-setting-note";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";

  let {
    serverIds,
    setting,
    label,
    description,
    inputLabel,
    visible = true,
    managed,
  }: {
    serverIds: string[];
    setting: "archivedAutomationRetentionDays" | "unfiledRecordingRetentionDays" | "sessionRepositoryRetentionDays";
    label: string;
    description: string;
    inputLabel: string;
    visible?: boolean;
    managed?: ManagedSettingNote;
  } = $props();
  const savedDays = $derived(serverIds.map((serverId) => hostSettingsStore.configFor(serverId)?.[setting]));
  const shown = $derived(scopedValue(savedDays));
  const isSaving = $derived(serverIds.some((serverId) => hostSettingsStore.isSaving(serverId, setting)));
  const isUnavailable = $derived(savedDays.some((days) => days === undefined) || isSaving);
  let rangeError = $state("");
  const error = $derived(rangeError || serverIds.map((serverId) => hostSettingsStore.errorFor(serverId, setting)).find(Boolean) || "");

  function save(days: number) {
    const isInRange = Number.isInteger(days) && days >= 1 && days <= 3650;
    rangeError = isInRange ? "" : "Enter a whole number from 1 to 3650 days.";
    if (!isInRange) return;
    for (const serverId of serverIds) void hostSettingsStore.update(serverId, { [setting]: days });
  }
</script>

<SettingsRow {label} {description} {visible} {managed} bodyVisible={!!error}>
  {#snippet labelExtra()}
    {#if shown.isMixed}<SettingsMixedBadge />{/if}
  {/snippet}
  {#snippet control()}
    <div class="flex items-center gap-2 text-workspace-chrome text-muted-foreground">
      <Input
        type="number"
        min={1}
        max={3650}
        step={1}
        value={shown.isMixed ? "" : (shown.value ?? "")}
        placeholder={shown.isMixed ? "Mixed" : undefined}
        disabled={isUnavailable}
        aria-label={inputLabel}
        class="w-20 tabular-nums"
        onchange={(event) => save(Number(event.currentTarget.value))}
      />
      <span>{isSaving ? "Saving…" : "days"}</span>
    </div>
  {/snippet}
  {#snippet body()}
    <p class="text-xs text-destructive" role="alert">{error}</p>
  {/snippet}
</SettingsRow>
