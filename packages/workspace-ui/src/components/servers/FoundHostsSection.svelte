<script lang="ts">
  import type { FoundHostAnswer } from "@solus/contracts/settings";
  import { getSettingsContext, hostAvailabilityStore } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import HostOperatingSystemIcon from "./HostOperatingSystemIcon.svelte";

  const settings = getSettingsContext();
  const found = $derived(hostAvailabilityStore.foundHosts);

  function answer(hostId: string, value: FoundHostAnswer) {
    settings.setPersonal("foundHostAnswers", { ...settings.personal.values.foundHostAnswers, [hostId]: value });
    requestInputFocus();
  }
</script>

<SettingsSection
  label="In your account"
  description="Your other hosts. Connect one to use it from this device."
  visible={found.length > 0}
>
  {#each found as host (host.hostId)}
    <div class="flex items-center gap-3 px-4 py-3">
      <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--solus-surface-hover) text-(--solus-text-tertiary)">
        <HostOperatingSystemIcon os={host.os} cloud={false} size={15} />
      </span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-workspace-chrome font-medium text-(--solus-text-primary)">{host.label}</p>
        <p class="mt-0.5 truncate text-chrome-dense text-(--solus-text-tertiary)">{host.isReachable ? (host.answer === "not-now" ? "Not connected" : "Available") : "Its address is not shared with your account"}</p>
        {#if !host.isReachable}
          <p class="mt-1 text-chrome-dense text-pretty text-(--solus-text-tertiary)">On that computer, open Settings → Sharing & access and turn on Share this computer's address.</p>
        {/if}
      </div>
      {#if !host.isReachable}
        <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" aria-label={`Check ${host.label} again`} onclick={() => void hostAvailabilityStore.checkFoundHosts()}>Check again</Button>
      {:else}
        {#if host.answer === "unasked"}
          <Button variant="ghost" size="sm" class="shrink-0 pointer-coarse:min-h-11" aria-label={`Not now for ${host.label}`} onclick={() => answer(host.hostId, "not-now")}>Not now</Button>
        {/if}
        <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" aria-label={`Connect ${host.label}`} onclick={() => answer(host.hostId, "connect")}>Connect</Button>
      {/if}
    </div>
  {/each}
</SettingsSection>
