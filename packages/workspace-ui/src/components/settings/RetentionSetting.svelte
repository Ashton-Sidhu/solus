<script lang="ts">
  import { untrack } from "svelte";
  import { Input } from "../ui/input";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsMixedBadge from "./SettingsMixedBadge.svelte";
  import { scopedValue } from "./lib/settings-scope";
  import type { ManagedSettingNote } from "./policy/lib/managed-setting-note";
  import type { HostRetentionStore } from "../../contexts/hosts/host-retention.store.svelte";

  let {
    serverIds,
    store,
    label,
    description,
    inputLabel,
    visible = true,
    managed,
  }: {
    /** The servers in the Settings host scope, the primary first (docs/plans/settings-scope.md). */
    serverIds: string[];
    store: HostRetentionStore;
    label: string;
    description: string;
    inputLabel: string;
    visible?: boolean;
    /** The host policy's lock on this retention, on any of the servers. */
    managed?: ManagedSettingNote;
  } = $props();
  const states = $derived(serverIds.map((serverId) => store.states.get(serverId)));
  const shown = $derived(scopedValue(states.map((state) => state?.days ?? undefined)));
  const isSaving = $derived(states.some((state) => state?.saving));
  const isUnavailable = $derived(states.some((state) => state?.days == null) || isSaving);
  $effect(() => {
    const hostIds = serverIds;
    const target = store;
    return untrack(() => {
      const stops = hostIds.map((serverId) => target.watch(serverId));
      return () => { for (const stop of stops) stop(); };
    });
  });
</script>

<SettingsRow {label} {description} {visible} {managed}>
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
        onchange={(event) => { const days = Number(event.currentTarget.value); for (const serverId of serverIds) void store.save(serverId, days); }}
      />
      <span>{isSaving ? "Saving…" : "days"}</span>
    </div>
  {/snippet}
</SettingsRow>
