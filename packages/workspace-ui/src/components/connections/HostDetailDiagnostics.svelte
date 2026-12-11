<script lang="ts">
  import { diagnosticsSummaryText, formatResourceBytes, hotspotText } from "@solus/client-core/host-resource-watch";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { HostCpuHotspot, HostCpuProfile, HostDiagnostics } from "@solus/contracts/host-resources";
  import { toasts } from "../../lib/toasts";
  import { relativeTime } from "../../lib/relative-time";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import { Button } from "../ui/button";

  const PROFILE_SECONDS = 5;

  interface Props {
    serverId: string;
    diagnostics: HostDiagnostics;
  }

  let { serverId, diagnostics }: Props = $props();

  let cpuProfile = $state<HostCpuProfile | null>(null);
  let isRecording = $state(false);

  async function recordCpuProfile(): Promise<void> {
    isRecording = true;
    try {
      cpuProfile = await serverConnections.apiFor(serverId).hostCpuProfile(PROFILE_SECONDS);
    } catch (error) {
      toasts.error("Couldn't record a CPU profile", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      isRecording = false;
    }
  }
</script>

{#snippet hotspotList(hotspots: HostCpuHotspot[])}
  <ul class="cursor-text select-text text-chrome-dense text-(--solus-text-secondary)">
    {#each hotspots as hotspot, index (index)}
      <li class="flex gap-3 py-0.5">
        <span class="min-w-0 flex-1 break-words">{hotspotText(hotspot)}</span>
        <span class="shrink-0 tabular-nums">{hotspot.durationMs} ms</span>
      </li>
    {/each}
  </ul>
{/snippet}

<SettingsSection label="Solus server process" description="The process that answers each click and key on this host.">
  <SettingsRow label="Load" description={`${diagnosticsSummaryText(diagnostics)} · ${formatResourceBytes(diagnostics.residentBytes)} in memory · started ${relativeTime(diagnostics.startedAt)}`} />
  <SettingsRow
    label="Recent freezes"
    description={diagnostics.freezes.length === 0 ? "None since the server started." : "Times when the server could not answer."}
    bodyVisible={diagnostics.freezes.length > 0}
  >
    {#snippet body()}
      <ul class="mt-2 max-h-72 space-y-3 overflow-y-auto">
        {#each diagnostics.freezes as freeze (freeze.endedAt)}
          <li>
            <p class="text-chrome-dense tabular-nums text-(--solus-text-primary)">{freeze.durationMs} ms · {relativeTime(freeze.endedAt)}</p>
            {#if freeze.hotspots.length > 0}
              {@render hotspotList(freeze.hotspots)}
            {:else}
              <p class="text-chrome-dense text-(--solus-text-tertiary)">Cause not recorded</p>
            {/if}
          </li>
        {/each}
      </ul>
    {/snippet}
  </SettingsRow>
  <SettingsRow label="CPU profile" description="Records the server for 5 seconds and shows where the time went. Solus can pause for a moment at the start." bodyVisible={cpuProfile !== null}>
    {#snippet control()}
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={isRecording} onclick={() => void recordCpuProfile()}>
        {isRecording ? "Recording…" : "Record"}
      </Button>
    {/snippet}
    {#snippet body()}
      {#if cpuProfile}
        <div class="mt-2">
          {#if cpuProfile.hotspots.length > 0}
            {@render hotspotList(cpuProfile.hotspots)}
          {:else}
            <p class="text-chrome-dense text-(--solus-text-tertiary)">The server was idle.</p>
          {/if}
          <p class="mt-2 cursor-text break-all select-text text-chrome-dense text-(--solus-text-tertiary)">Saved on this host: {cpuProfile.filePath}</p>
        </div>
      {/if}
    {/snippet}
  </SettingsRow>
</SettingsSection>
