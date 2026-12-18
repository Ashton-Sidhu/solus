<script lang="ts">
  import { untrack } from "svelte";
  import { serviceLimitsChange, serviceLimitsDraft, SERVICE_LIMITS_RULE } from "@solus/client-core/service-installations";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { PERMISSION_MODE_LABELS } from "@solus/contracts/policy";
  import type { ServiceInstallation } from "@solus/contracts/services";
  import { PERMISSION_MODES } from "@solus/contracts/types";
  import { Button } from "../../ui/button";
  import { Input } from "../../ui/input";
  import { Switch } from "../../ui/switch";
  import SettingsSelect from "../SettingsSelect.svelte";
  import { serviceInstallationsStore as store, type ServicesScope } from "./service-installations.store.svelte";

  interface Props {
    installation: ServiceInstallation;
    scope: ServicesScope;
    onClose: () => void;
  }
  let { installation, scope, onClose }: Props = $props();

  const idPrefix = $props.id();
  const draft = $state(untrack(() => serviceLimitsDraft(installation)));
  let error = $state("");
  const isSaving = $derived(store.busyInstallationId === installation.id);

  const NUMBERS = [
    { key: "maxOpenRuns", label: settingsDefinitions["services.max-open-runs"].label, max: 100 },
    { key: "maxRunsPerDay", label: settingsDefinitions["services.max-runs-per-day"].label, max: 5000 },
    { key: "maxMinutes", label: settingsDefinitions["services.max-minutes"].label, max: 1440 },
  ] as const;
  const MODES = PERMISSION_MODES.map((mode) => ({ value: mode, label: PERMISSION_MODE_LABELS[mode] }));

  async function save(event: SubmitEvent) {
    event.preventDefault();
    const change = serviceLimitsChange(draft);
    if (!change) {
      error = SERVICE_LIMITS_RULE;
      return;
    }
    error = (await store.change(scope, installation.id, change)) ?? "";
    if (!error) onClose();
  }
</script>

<form class="flex flex-col gap-4 rounded-lg border border-border p-3" onsubmit={save}>
  <div class="grid grid-cols-1 gap-3 @min-[30rem]/pane:grid-cols-3">
    {#each NUMBERS as { key, label, max } (key)}
      <div class="flex flex-col gap-1">
        <label for="{idPrefix}-{key}" class="text-[13px] text-foreground">{label}</label>
        <Input
          id="{idPrefix}-{key}"
          type="number"
          inputmode="numeric"
          min={1}
          {max}
          required
          dictation={false}
          disabled={isSaving}
          value={draft[key]}
          oninput={(event) => (draft[key] = event.currentTarget.value)}
        />
      </div>
    {/each}
  </div>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div class="flex min-w-0 flex-1 basis-48 flex-col">
      <span class="text-[13px] text-foreground">{settingsDefinitions["services.max-permission-mode"].label}</span>
      <span class="text-xs text-muted-foreground">{settingsDefinitions["services.max-permission-mode"].description}</span>
    </div>
    <SettingsSelect
      options={MODES}
      value={draft.maxPermissionMode}
      onSelect={(mode) => (draft.maxPermissionMode = mode)}
      ariaLabel={settingsDefinitions["services.max-permission-mode"].label}
      disabled={isSaving}
    />
  </div>
  <div class="flex items-center justify-between gap-4">
    <div class="flex min-w-0 flex-1 flex-col">
      <span class="text-[13px] text-foreground">{settingsDefinitions["services.read-trace"].label}</span>
      <span class="text-pretty text-xs text-muted-foreground">{settingsDefinitions["services.read-trace"].description}</span>
    </div>
    <Switch
      checked={draft.canReadTrace}
      disabled={isSaving}
      onCheckedChange={(next) => (draft.canReadTrace = next)}
      aria-label={settingsDefinitions["services.read-trace"].label}
    />
  </div>
  {#if error}<p role="alert" class="text-[13px] text-destructive">{error}</p>{/if}
  <div class="flex justify-end gap-2">
    <Button type="button" variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" disabled={isSaving} onclick={onClose}>Cancel</Button>
    <Button type="submit" size="sm" class="pointer-coarse:min-h-11" disabled={isSaving}>{isSaving ? "Saving…" : "Save"}</Button>
  </div>
</form>
