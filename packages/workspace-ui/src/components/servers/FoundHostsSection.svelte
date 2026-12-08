<script lang="ts">
  import type { FoundHostAnswer } from "@solus/contracts/settings";
  import { getSettingsContext, hostAvailabilityStore } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import HostOperatingSystemIcon from "./HostOperatingSystemIcon.svelte";

  const settings = getSettingsContext();
  const found = $derived(hostAvailabilityStore.foundHosts);

  function answer(installationId: string, value: FoundHostAnswer) {
    settings.setPersonal("foundHostAnswers", { ...settings.personal.values.foundHostAnswers, [installationId]: value });
    requestInputFocus();
  }
</script>

<SettingsSection
  label="In your account"
  description="Your other hosts. Connect one to use it from this device."
  visible={found.length > 0}
>
  {#each found as host (host.installationId)}
    <div class="flex items-center gap-3 px-4 py-3">
      <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--solus-surface-hover) text-(--solus-text-tertiary)">
        <HostOperatingSystemIcon os={host.os} cloud={false} size={15} />
      </span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-workspace-chrome font-medium text-(--solus-text-primary)">{host.label}</p>
        <p class="mt-0.5 truncate text-chrome-dense text-(--solus-text-tertiary)">{host.answer === "not-now" ? "Not connected" : "Available"}</p>
      </div>
      {#if host.answer === "unasked"}
        <Button variant="ghost" size="sm" class="shrink-0 pointer-coarse:min-h-11" aria-label={`Not now for ${host.label}`} onclick={() => answer(host.installationId, "not-now")}>Not now</Button>
      {/if}
      <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" aria-label={`Connect ${host.label}`} onclick={() => answer(host.installationId, "connect")}>Connect</Button>
    </div>
  {/each}
</SettingsSection>
