<script lang="ts">
  import { Ellipsis } from "@lucide/svelte";
  import { atlassianStore } from "../../contexts/atlassian/atlassian.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import IntegrationDialog from "../settings/IntegrationDialog.svelte";
  import IntegrationRow from "../settings/IntegrationRow.svelte";
  import { PROVIDER_LOGOS } from "../settings/lib/provider-logos";
  import AtlassianConnectForm from "./AtlassianConnectForm.svelte";

  let { serverId }: { serverId: string } = $props();

  let isDialogOpen = $state(false);
  const isConnected = $derived(atlassianStore.connected(serverId));
  const description = $derived(
    isConnected
      ? `${atlassianStore.siteName(serverId)} · ${atlassianStore.productSummary(serverId)}${atlassianStore.connectedWithApiToken(serverId) ? " · API token" : ""}`
      : "Read and write Jira issues.",
  );

  function dialogClosed() {
    if (atlassianStore.awaitingBrowser(serverId)) void atlassianStore.cancelBrowserWait(serverId);
    atlassianStore.clearFailure(serverId);
  }

  async function disconnect() {
    await atlassianStore.disconnect(serverId);
    requestInputFocus();
  }
</script>

<IntegrationRow name="Atlassian" logo={PROVIDER_LOGOS.atlassian} {description} {isConnected} testId="connections-row-atlassian">
  {#snippet action()}
    {#if isConnected}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-sm" class="text-muted-foreground pointer-coarse:tap-area" aria-label="More actions for Atlassian"><Ellipsis size={16} /></Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(16rem,calc(100vw-2rem))]">
          <DropdownMenu.Item variant="destructive" onSelect={() => void disconnect()}>Disconnect</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {:else}
      <Button variant="outline" size="sm" class="pointer-coarse:min-h-11"
        onclick={() => (isDialogOpen = true)} aria-label="Connect Atlassian">Connect</Button>
    {/if}
  {/snippet}
</IntegrationRow>

<IntegrationDialog
  bind:isOpen={isDialogOpen}
  title="Connect Atlassian"
  description="Connect your Atlassian site to use Jira tasks."
  logo={PROVIDER_LOGOS.atlassian}
  onClose={dialogClosed}
  testId="atlassian-connect-dialog"
>
  <AtlassianConnectForm {serverId} onconnected={() => { isDialogOpen = false; requestInputFocus(); }} />
</IntegrationDialog>
