<script lang="ts">
  /**
   * The person's connection to the Atlassian CLI server, in the server's row
   * (docs/plans/atlassian-cli-server.md §6 and §7): the account, the site with
   * "Change site", the sign-in method, the CLI's version, the switch for the
   * commands that use Rovo credits, and "Sign out". The row gives its own
   * `field`, so these rows read as its other rows do.
   */
  import { tick, untrack, type Snippet } from "svelte";
  import { LoaderCircle } from "@lucide/svelte";
  import { Button } from "../../ui/button";
  import { Switch } from "../../ui/switch";
  import MarkdownAlert from "../../ui/MarkdownAlert.svelte";
  import { mcpStore } from "../../../contexts/mcp";
  import AtlassianCliSitePicker from "./AtlassianCliSitePicker.svelte";
  import { atlassianCliVersionText } from "@solus/contracts/atlassian-cli";
  import { signInMethodText, siteHost } from "./lib/cli-setup-steps";

  interface Props {
    serverId: string;
    integrationId: string;
    integrationName: string;
    hostLabel: string;
    isOffline?: boolean;
    /** One labelled row of the server's card. */
    field: Snippet<[string, Snippet]>;
  }

  let { serverId, integrationId, integrationName, hostLabel, isOffline = false, field }: Props = $props();

  let isChangingSite = $state(false);
  /** The person asked to change the site, and the host sent no list of the account's sites. */
  let hasNoSiteList = $state(false);
  let changeSiteEl = $state<HTMLElement | null>(null);

  const hostSetup = $derived(mcpStore.cliSetups.states.get(serverId));
  const setup = $derived(hostSetup?.setup ?? null);
  const pending = $derived(hostSetup?.pending ?? null);
  const flow = $derived(mcpStore.integrations.connectFlow(serverId, integrationId));
  const label = $derived(mcpStore.integrations.connection(serverId, integrationId)?.label?.trim() ?? "");

  $effect(() => {
    const hostId = serverId;
    const id = integrationId;
    return untrack(() => mcpStore.cliSetups.watch(hostId, id));
  });

  /** The list is the one of the setup, kept by the store. Without one, the host reads the sites again. */
  async function changeSite() {
    hasNoSiteList = false;
    if (!hostSetup?.sites.length) await mcpStore.cliSetups.reloadSites(serverId, integrationId);
    if (!mcpStore.cliSetups.states.get(serverId)?.sites.length) {
      hasNoSiteList = mcpStore.cliSetups.states.get(serverId)?.setup?.site.state === "done";
      return;
    }
    isChangingSite = true;
  }

  async function closeSitePicker() {
    isChangingSite = false;
    await tick();
    changeSiteEl?.focus();
  }
</script>

{#snippet busy(text: string)}
  <p role="status" class="flex items-center gap-2 text-workspace-chrome text-muted-foreground">
    <LoaderCircle size={14} class="shrink-0 animate-spin motion-reduce:animate-none" />{text}
  </p>
{/snippet}

{#snippet failure(message: string)}
  {#snippet body()}<p class="m-0 break-words text-pretty">{message}</p>{/snippet}
  <div role="alert"><MarkdownAlert alertType="error" content={body} /></div>
{/snippet}

{#snippet account()}
  <div class="flex flex-wrap items-center justify-between gap-2">
    <p class="min-w-0 flex-1 truncate text-workspace-chrome text-foreground">{setup?.signIn.state === "done" ? setup.signIn.account : label || "Connected"}</p>
    {#if flow?.kind === "disconnecting"}
      {@render busy("Signing out…")}
    {:else}
      <Button variant="destructive" size="sm" class="pointer-coarse:min-h-11" aria-label="Sign out of {integrationName}" disabled={isOffline}
        onclick={() => void mcpStore.integrations.disconnect(serverId, integrationId)}>Sign out</Button>
    {/if}
  </div>
  {#if flow?.kind === "failed"}
    <p role="alert" class="break-words text-chrome-dense text-(--solus-status-error)">{flow.message}</p>
  {/if}
{/snippet}

{#snippet site()}
  {@const siteStep = setup?.site}
  <div class="flex min-w-0 flex-col gap-3 text-workspace-chrome">
    {#if !siteStep && hostSetup?.status !== "loading"}
      <p class="text-foreground">—</p>
    {:else if !siteStep || siteStep.state === "waiting" || siteStep.state === "loading" || pending === "reload-sites"}
      {@render busy("Reading your sites…")}
    {:else if siteStep.state === "failed"}
      {@render failure(siteStep.message)}
      <div><Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={isOffline} onclick={() => void mcpStore.cliSetups.reloadSites(serverId, integrationId)}>Try again</Button></div>
    {:else if siteStep.state === "choosing"}
      <AtlassianCliSitePicker {serverId} {integrationId} sites={siteStep.sites} actionLabel="Save" {isOffline} />
    {:else if isChangingSite}
      <AtlassianCliSitePicker {serverId} {integrationId} sites={hostSetup?.sites ?? []} currentCloudId={siteStep.site.cloudId} actionLabel="Save" {isOffline}
        onChosen={() => void closeSitePicker()} onCancel={() => void closeSitePicker()} />
    {:else}
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="min-w-0 flex-1 truncate text-foreground" title={siteStep.site.name}>{siteHost(siteStep.site)}</p>
        <Button bind:ref={changeSiteEl} variant="outline" size="sm" class="pointer-coarse:min-h-11" aria-label="Change the site of {integrationName}" disabled={isOffline}
          onclick={() => void changeSite()}>Change site</Button>
      </div>
      {#if hasNoSiteList}
        <p class="text-pretty text-chrome-dense text-(--solus-text-secondary)">{hostLabel} sent no list of the other sites of this account.</p>
      {/if}
    {/if}
    {#if hostSetup?.error && (isChangingSite || siteStep?.state === "choosing")}
      {@render failure(hostSetup.error)}
    {/if}
  </div>
{/snippet}

{#snippet signInMethod()}
  <p class="text-workspace-chrome text-foreground">{setup?.signIn.state === "done" ? signInMethodText(setup.signIn.method) : "—"}</p>
{/snippet}

{#snippet cli()}
  <p class="text-workspace-chrome text-foreground">{(setup && atlassianCliVersionText(setup.install, hostLabel)) || "—"}</p>
{/snippet}

{#snippet rovoCommands()}
  <div class="flex items-center justify-between gap-3 pointer-coarse:min-h-11">
    <p id="atlassian-cli-rovo-{integrationId}" class="min-w-0 flex-1 text-pretty text-workspace-chrome text-(--solus-text-secondary)">Cross-product context. Uses Rovo credits.</p>
    <Switch
      bind:checked={() => setup?.rovoCommands ?? false, (isOn) => void mcpStore.cliSetups.setRovoCommands(serverId, integrationId, isOn)}
      disabled={isOffline || !setup || pending === "rovo-commands"}
      aria-label="Rovo commands"
      aria-describedby="atlassian-cli-rovo-{integrationId}"
    />
  </div>
  {#if hostSetup?.error && !isChangingSite && setup?.site.state === "done"}
    <p role="alert" class="break-words text-chrome-dense text-(--solus-status-error)">{hostSetup.error}</p>
  {/if}
{/snippet}

{#if !setup && hostSetup?.status === "error"}
  <div class="flex flex-wrap items-center justify-between gap-3 py-3.5">
    <p role="alert" class="text-workspace-chrome text-(--solus-status-error)">Solus could not read the connection from {hostLabel}.</p>
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={isOffline} onclick={() => void mcpStore.cliSetups.reload(serverId)}>Retry</Button>
  </div>
{/if}
{@render field("Account", account)}
{@render field("Site", site)}
{@render field("Sign-in", signInMethod)}
{@render field("CLI", cli)}
{@render field("Rovo commands", rovoCommands)}
