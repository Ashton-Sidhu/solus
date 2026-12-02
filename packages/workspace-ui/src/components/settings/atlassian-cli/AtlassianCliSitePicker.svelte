<script lang="ts">
  /**
   * The sites of an Atlassian account, to pick the one that the person's calls
   * use (docs/plans/atlassian-cli-server.md §6). The same list is the
   * "Choose site" step of the setup and "Change site" of a connection.
   */
  import type { AtlassianCliSite } from "@solus/contracts/atlassian-cli";
  import { mcpStore } from "../../../contexts/mcp";
  import AtlassianCliAction from "./AtlassianCliAction.svelte";
  import AtlassianCliOptions from "./AtlassianCliOptions.svelte";
  import { siteHost } from "./lib/cli-setup-steps";

  interface Props {
    serverId: string;
    integrationId: string;
    sites: AtlassianCliSite[];
    /** The site of the connection now, when it has one. */
    currentCloudId?: string;
    /** The word on the action: "Continue" in the setup, "Save" for a change. */
    actionLabel: string;
    compact?: boolean;
    isOffline?: boolean;
    /** The host took the site. */
    onChosen?: () => void;
    /** With it, the list has a Cancel. */
    onCancel?: () => void;
  }

  let { serverId, integrationId, sites, currentCloudId, actionLabel, compact = false, isOffline = false, onChosen, onCancel }: Props = $props();

  /** The person's pick; until they pick, the site of the connection, else the first one. */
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
