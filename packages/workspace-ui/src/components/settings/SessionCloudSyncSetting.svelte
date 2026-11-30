<script lang="ts">
  import { sessionCloudSyncSwitchState } from "@solus/contracts/host-policies";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { policiesOn } from "../../contexts/policy/work-policy.svelte";
  import { Switch } from "../ui/switch";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsMixedBadge from "./SettingsMixedBadge.svelte";
  import { firstLock, scopedValue } from "./lib/settings-scope";

  /** The servers in the Settings host scope, the primary first (docs/plans/settings-scope.md). */
  let { serverIds }: { serverIds: string[] } = $props();
  const states = $derived(serverIds.map((serverId) => hostSettingsStore.states.get(serverId)));
  const views = $derived(serverIds.map((serverId, index) => sessionCloudSyncSwitchState(policiesOn(serverId), states[index]?.sessionCloudSync ?? true)));
  const shown = $derived(scopedValue(views.map((view) => view.checked)));
  const lockedBy = $derived(firstLock(views.map((view) => view.lockedBy ?? undefined)));
  const managed = $derived(lockedBy ? { lockedEverywhere: true, lines: [lockedBy] } : undefined);
  const error = $derived(states.find((state) => state?.error)?.error ?? "");
  const isUnavailable = $derived(states.some((state) => !state || state.saving));
</script>

<SettingsRow
  label="Save sessions to Solus Cloud"
  description="Upload the full conversation and code that is not committed. Applies to {serverIds.length > 1 ? 'each of these servers' : 'this host'}."
  {managed}
  bodyVisible={!!error}
>
  {#snippet labelExtra()}
    {#if shown.isMixed}<SettingsMixedBadge />{/if}
  {/snippet}
  {#snippet control()}
    <Switch
      checked={shown.isMixed ? false : (shown.value ?? true)}
      disabled={isUnavailable || !!lockedBy}
      onCheckedChange={(next) => { for (const serverId of serverIds) void hostSettingsStore.setSessionCloudSync(serverId, next); }}
      aria-label="Save sessions to Solus Cloud"
    />
  {/snippet}
  {#snippet body()}
    <p class="text-xs text-destructive" role="alert">{error}</p>
  {/snippet}
</SettingsRow>
