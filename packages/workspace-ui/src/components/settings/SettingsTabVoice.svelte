<script lang="ts">
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { DEFAULT_VOICE_MODEL_ID, type VoiceModelId } from "@solus/contracts/types";
  import { getSettingsContext, hosts } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { formatVoiceModelBytes } from "./lib/voice-model-bytes";
  import { Button } from "../ui/button";
  import { Switch } from "../ui/switch";
  import VoiceDictionaryField from "./VoiceDictionaryField.svelte";
  import SettingsSelect from "./SettingsSelect.svelte";
  import SettingsSection from "./SettingsSection.svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import { supportsSettingsSurface } from "@solus/client-core/host-capabilities";
  import SettingsHostUnsupported from "./SettingsHostUnsupported.svelte";

  interface Props {
    serverId: string;
    hostLabel: string;
  }
  let { serverId, hostLabel }: Props = $props();

  const settings = getSettingsContext();
  const host = $derived(hosts.get(serverId));
  const capabilities = $derived(host.capabilityRecord);
  const isSupported = $derived(supportsSettingsSurface(capabilities, "voice"));
  const modelStatus = $derived(isSupported ? host.voiceStatus : { state: "checking" as const });
  const modelProgressPct = $derived(isSupported ? host.voiceProgressPct : null);
  let switchingModel = $state(false);

  const silenceOptions = [1000, 1500, 2000, 3000, 4000, 5000, 6000, 8000].map((ms) => ({
    value: String(ms),
    label: `${ms / 1000}s`,
  }));

  const availableModels = $derived(modelStatus.models ?? []);
  const selectedModelId = $derived<VoiceModelId>(modelStatus.modelId ?? DEFAULT_VOICE_MODEL_ID);
  const selectedModel = $derived(
    availableModels.find((option) => option.id === selectedModelId) ?? availableModels[0] ?? null,
  );
  const modelSelectOptions = $derived(
    availableModels.map((option) => ({
      value: option.id,
      label: option.default ? `${option.label} (Default)` : option.label,
    })),
  );

  const downloadInFlight = $derived(
    modelStatus.state === "downloading" || modelStatus.state === "installing",
  );

  const modelStatusLine = $derived.by(() => {
    const status = modelStatus;
    if (status.state === "ready") return "Ready";
    if (status.state === "installing") return "Installing...";
    if (status.state === "error") return status.error ? `Failed: ${status.error}` : "Download failed";
    if (status.state === "downloading") {
      const received = formatVoiceModelBytes(status.receivedBytes);
      const total = formatVoiceModelBytes(status.totalBytes);
      return total ? `Downloading - ${received} / ${total}` : "Downloading...";
    }
    return "Checking...";
  });

  const modelDescription = $derived.by(() => {
    if (!selectedModel) return `Parakeet Unified English 0.6B Q8 — ${modelStatusLine}`;
    const size = formatVoiceModelBytes(selectedModel.sizeBytes);
    const details = size ? `${selectedModel.description} · ${size}` : selectedModel.description;
    return `${details} — ${modelStatusLine}`;
  });

  async function handleSelectModel(nextModelId: VoiceModelId): Promise<void> {
    if (switchingModel || nextModelId === selectedModelId) return;
    switchingModel = true;
    try {
      await host.selectVoiceModel(nextModelId);
    } catch (error) {
      toasts.show({
        message: error instanceof Error ? error.message : "Could not switch voice model",
        variant: "error",
      });
    } finally {
      switchingModel = false;
    }
  }
</script>

<SettingsSection {...settingsDefinitions["voice.section-microphone"]}>
  <SettingsRow {...settingsDefinitions["voice.raw-audio"]}>
    {#snippet control()}
      <Switch
        checked={settings.rawAudio}
        onCheckedChange={(enabled) => settings.setDevice("rawAudio", enabled)}
        size="default"
        aria-label="Raw audio"
      />
    {/snippet}
  </SettingsRow>
</SettingsSection>

{#if capabilities === undefined}
  <div class="py-10 text-center text-workspace-chrome text-(--solus-text-tertiary)" role="status">
    Checking voice support…
  </div>
{:else if !isSupported}
  <SettingsHostUnsupported feature="Voice features" {hostLabel} />
{:else}
<SettingsSection {...settingsDefinitions["voice.section-dictation"]}>
  <SettingsRow
    {...settingsDefinitions["voice.auto-send-transcripts"]}
  >
    {#snippet control()}
      <Switch
        checked={settings.autoSendVoiceTranscripts}
        onCheckedChange={(enabled) => settings.setDevice("autoSendVoiceTranscripts", enabled)}
        size="default"
        aria-label="Toggle auto-send for voice transcripts"
      />
    {/snippet}
  </SettingsRow>

  <SettingsRow
    {...settingsDefinitions["voice.silence-threshold"]}
  >
    {#snippet control()}
      <SettingsSelect
        options={silenceOptions}
        value={String(settings.vadSilenceMs)}
        onSelect={(value) => settings.setDevice("vadSilenceMs", Number(value))}
        ariaLabel="Silence threshold"
      />
    {/snippet}
  </SettingsRow>
</SettingsSection>

{#snippet modelControls()}
  <div class="flex flex-wrap items-center justify-end gap-2">
    {#if modelSelectOptions.length > 1}
      <SettingsSelect
        options={modelSelectOptions}
        value={selectedModelId}
        onSelect={(value) => void handleSelectModel(value)}
        ariaLabel="Voice model"
        disabled={switchingModel}
      />
    {/if}
    {#if modelStatus.state === "error"}
      <Button
        variant="outline"
        size="sm"
        class="pointer-coarse:min-h-11"
        onclick={() => void host.retryVoiceModel()}
      >Retry</Button>
    {/if}
  </div>
{/snippet}

{#snippet downloadProgress()}
  <div class="h-1.5 overflow-hidden rounded-full bg-(--solus-input-bg-soft)">
    <div
      class="h-full rounded-full bg-(--solus-accent) transition-[width] duration-300"
      style="width:{modelStatus.state === 'installing' ? 100 : modelProgressPct ?? 8}%"
    ></div>
  </div>
{/snippet}

<SettingsSection {...settingsDefinitions["voice.section-model"]}>
  <SettingsRow
    {...settingsDefinitions["voice.voice-model"]}
    description={modelDescription}
    control={modelSelectOptions.length > 1 || modelStatus.state === "error" ? modelControls : undefined}
    body={downloadInFlight ? downloadProgress : undefined}
  />
</SettingsSection>
{/if}

<VoiceDictionaryField />
