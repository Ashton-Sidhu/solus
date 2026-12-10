<script lang="ts">
  import { settingVisible } from "@solus/client-core/settings-search";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { telemetrySettings as settingItems } from "./lib/settings-search-data";
  import { untrack } from "svelte";
  import type { OtelSettings } from "@solus/contracts/types";
  import { hostSettingsStore } from "../../contexts/app/host-settings.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { Switch } from "../ui/switch";
  import SettingsRow from "./SettingsRow.svelte";
  import { hostLock } from "./policy/managed-setting.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import { otelStatusStore } from "./otel-status.store.svelte";

  interface Props {
    serverId: string;
    searchQuery?: string;
  }

  let { serverId, searchQuery = "" }: Props = $props();

  const settings = $derived(hostSettingsStore.configFor(serverId)?.otel ?? null);
  const status = $derived(otelStatusStore.statuses.get(serverId) ?? null);
  const error = $derived(hostSettingsStore.errorFor(serverId, "otel") || otelStatusStore.errors.get(serverId) || "");
  const managed = $derived(status?.managedByEnvironment === true);
  const otelLock = $derived(hostLock(serverId, "otel"));
  const locked = $derived(!settings || !status || managed || otelLock !== undefined);

  let endpointDraft = $state<string | null>(null);
  let headersDraft = $state<string | null>(null);
  const endpoint = $derived(endpointDraft ?? settings?.endpoint ?? "");
  const headers = $derived(headersDraft ?? settings?.headers ?? "");

  $effect(() => {
    const watchedServerId = serverId;
    return untrack(() => otelStatusStore.watch(watchedServerId));
  });

  const connectionDirty = $derived(
    endpoint.trim() !== (settings?.endpoint ?? "") ||
      headers.trim() !== (settings?.headers ?? ""),
  );

  const activeSignals = $derived(
    status
      ? [
          ...(status.active.traces ? ["traces and logs"] : []),
          ...(status.active.metrics ? ["metrics"] : []),
        ]
      : [],
  );

  const statusLine = $derived.by(() => {
    if (!status) return "Reading this host's telemetry settings…";
    if (activeSignals.length === 0) {
      return managed
        ? "This host's environment sets no OTLP endpoint, so nothing is exported."
        : "Nothing is exported. Telemetry stays in this host's local database.";
    }
    const list = activeSignals.join(", ");
    return managed
      ? `Exporting ${list}, configured by this host's environment variables.`
      : `Exporting ${list}.`;
  });


  const isVisible = (id: string) => settingVisible(searchQuery, settingItems, id);

  const anyVisible = $derived(settingItems.some((item) => isVisible(item.id)));

  async function update(otel: Partial<OtelSettings>): Promise<boolean> {
    const isSaved = await hostSettingsStore.update(serverId, { otel });
    if (isSaved) void otelStatusStore.load(serverId);
    requestInputFocus();
    return isSaved;
  }

  async function saveConnection(): Promise<void> {
    if (!(await update({ endpoint: endpoint.trim(), headers: headers.trim() }))) return;
    endpointDraft = null;
    headersDraft = null;
  }
</script>

<SettingsSection {...settingsDefinitions["telemetry.section-opentelemetry"]} visible={isVisible("export")}>
  <SettingsRow
    {...settingsDefinitions["telemetry.export"]}
    managed={otelLock}
    description={statusLine}
    visible={isVisible("export")}
  >
    {#snippet control()}
      <Switch
        checked={settings?.enabled === true}
        disabled={locked || (settings?.endpoint ?? "") === ""}
        onCheckedChange={(enabled) => void update({ enabled })}
        aria-label="Export telemetry over OTLP"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["telemetry.endpoint"]}
    visible={isVisible("endpoint")}
    bodyVisible={isVisible("endpoint")}
  >
    {#snippet body()}
      <div class="space-y-2">
        <Input
          bind:value={() => endpoint, (value) => (endpointDraft = value)}
          disabled={locked}
          type="url"
          spellcheck={false}
          placeholder="https://otlp.example.com"
          aria-label="OTLP collector endpoint"
        />
        <Input
          bind:value={() => headers, (value) => (headersDraft = value)}
          disabled={locked}
          spellcheck={false}
          placeholder="Authorization=Bearer …, x-tenant=acme"
          aria-label="OTLP headers"
        />
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="min-w-52 flex-1 text-pretty text-xs text-muted-foreground">
            {#if managed}
              This host sets OTEL_EXPORTER_OTLP_* environment variables. They take
              precedence, so these fields are read-only until they are unset.
            {:else}
              Headers are comma-separated key=value pairs — how a hosted collector
              authorizes this host. They are stored on the host, never on this device.
            {/if}
          </p>
          <Button size="sm" class="pointer-coarse:min-h-11" disabled={locked || !connectionDirty} onclick={() => void saveConnection()}>
            Save endpoint
          </Button>
        </div>
      </div>
    {/snippet}
  </SettingsRow>
</SettingsSection>

<SettingsSection {...settingsDefinitions["telemetry.section-signals"]} visible={isVisible("signals") || isVisible("metrics")}>
  <SettingsRow
    {...settingsDefinitions["telemetry.signals"]}
    visible={isVisible("signals")}
  >
    {#snippet control()}
      <Switch
        checked={settings?.exportTraces === true}
        disabled={locked}
        onCheckedChange={(exportTraces) => void update({ exportTraces })}
        aria-label="Export traces and logs"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["telemetry.signals-metrics"]}
    visible={isVisible("metrics")}
  >
    {#snippet control()}
      <Switch
        checked={settings?.exportMetrics === true}
        disabled={locked}
        onCheckedChange={(exportMetrics) => void update({ exportMetrics })}
        aria-label="Export metrics"
      />
    {/snippet}
  </SettingsRow>
</SettingsSection>

{#if error}
  <p class="px-1 text-xs text-(--failure)">{error}</p>
{/if}

{#if !anyVisible}
  <div class="py-8 text-center text-workspace-chrome text-(--solus-text-tertiary)">
    No settings match your search
  </div>
{/if}
