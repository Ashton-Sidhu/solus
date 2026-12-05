<script lang="ts">
  import type { AtlassianCliSite } from "@solus/contracts/atlassian-cli";
  import { mcpStore } from "../../../contexts/mcp";
  import AtlassianCliAction from "./AtlassianCliAction.svelte";
  import AtlassianCliOptions from "./AtlassianCliOptions.svelte";
  import { siteHost } from "./lib/cli-setup-steps";

  interface Props {
    serverId: string;
    integrationId: string;
    sites: AtlassianCliSite[];
    currentCloudId?: string;
    actionLabel: string;
    compact?: boolean;
    isOffline?: boolean;
    onChosen?: () => void;
    onCancel?: () => void;
  }

  let { serverId, integrationId, sites, currentCloudId, actionLabel, compact = false, isOffline = false, onChosen, onCancel }: Props = $props();

  let pickedCloudId = $state("");
  const cloudId = $derived(pickedCloudId || currentCloudId || sites[0]?.cloudId || "");
  const isSaving = $derived(mcpStore.cliSetups.states.get(serverId)?.pending === "choose-site");

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!cloudId) return;
    if (await mcpStore.cliSetups.chooseSite(serverId, integrationId, cloudId)) onChosen?.();
  }
</script>

<form class="flex min-w-0 flex-col gap-3" onsubmit={submit}>
  <AtlassianCliOptions legend="Site" name="atlassian-cli-site-{integrationId}" disabled={isOffline || isSaving}
    options={sites.map((site) => ({ value: site.cloudId, title: siteHost(site), hint: site.name }))}
    bind:value={() => cloudId, (value) => { pickedCloudId = value; }} />
  <div class="flex flex-wrap items-center gap-2 {compact ? 'flex-row-reverse justify-start' : ''}">
    <AtlassianCliAction kind="main" type="submit" {compact} disabled={isOffline || isSaving || !cloudId}>{isSaving ? "Saving…" : actionLabel}</AtlassianCliAction>
    {#if onCancel}
      <AtlassianCliAction kind="quiet" {compact} disabled={isSaving} onclick={onCancel}>Cancel</AtlassianCliAction>
    {/if}
  </div>
</form>
