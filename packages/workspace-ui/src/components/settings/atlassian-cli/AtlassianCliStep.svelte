<script lang="ts">
  /**
   * The open step of the Atlassian CLI's setup
   * (docs/plans/atlassian-cli-server.md §13): Install, Sign in, or Choose
   * site. The host owns the setup and `mcpStore.cliSetups` follows it, so the
   * connect dialog, the server's row, and the connect card show the same step.
   * A message of a step is a callout: a warning for a state that one action
   * recovers, an error for a failure of the step.
   */
  import { LoaderCircle } from "@lucide/svelte";
  import { Progress } from "../../ui/progress";
  import MarkdownAlert from "../../ui/MarkdownAlert.svelte";
  import { mcpStore } from "../../../contexts/mcp";
  import AtlassianCliAction from "./AtlassianCliAction.svelte";
  import AtlassianCliCode from "./AtlassianCliCode.svelte";
  import AtlassianCliSitePicker from "./AtlassianCliSitePicker.svelte";
  import AtlassianCliTokenForm from "./AtlassianCliTokenForm.svelte";
  import { ATLASSIAN_API_TOKENS_URL, downloadPercent, downloadText, qualifiedCliSetup, type CliSetupStepKey } from "./lib/cli-setup-steps";

  interface Props {
    serverId: string;
    integrationId: string;
    step: CliSetupStepKey;
    /** The person signs in with an API token, not with a code. The surface keeps it, because the step's title says it. */
    usesApiToken?: boolean;
    /** The connect card's buttons. */
    compact?: boolean;
    isOffline?: boolean;
    /** Where the person chose the CLI as one of two methods: the way back to the Rovo MCP server when this host cannot run the CLI. */
    onUseRovo?: () => void;
    /**
     * This step shows its own Cancel for a download or a sign-in that runs.
     * False in the connect dialog, whose footer has the one Cancel.
     */
    ownsCancel?: boolean;
  }

  let { serverId, integrationId, step, usesApiToken = $bindable(false), compact = false, isOffline = false, onUseRovo, ownsCancel = true }: Props = $props();

  const hostSetup = $derived(mcpStore.cliSetups.states.get(serverId));
  const connection = $derived(mcpStore.integrations.connection(serverId, integrationId));
  const setup = $derived(hostSetup?.setup ? qualifiedCliSetup(hostSetup.setup, connection) : null);
  const pending = $derived(hostSetup?.pending ?? null);
  const requestError = $derived(hostSetup?.error ?? "");

  function useApiToken() {
    mcpStore.cliSetups.clearError(serverId);
    usesApiToken = true;
    void mcpStore.integrations.openInBrowser(ATLASSIAN_API_TOKENS_URL);
  }

  /** Back to the code. A code that waits stays; else the person asked for one now. */
  function useOAuth() {
    mcpStore.cliSetups.clearError(serverId);
    usesApiToken = false;
    const signInState = hostSetup?.setup?.signIn.state;
    if (signInState === "waiting" || signInState === "failed") void mcpStore.cliSetups.signIn(serverId, integrationId);
  }
</script>

{#snippet busy(text: string)}
  <p role="status" class="flex items-center gap-2 text-(--solus-text-secondary)">
    <LoaderCircle size={14} class="shrink-0 animate-spin motion-reduce:animate-none" />{text}
  </p>
{/snippet}

{#snippet callout(kind: "warning" | "error", message: string)}
  {#snippet body()}<p class="m-0 break-words text-pretty">{message}</p>{/snippet}
  <div role="alert"><MarkdownAlert alertType={kind} content={body} /></div>
{/snippet}


{#if !setup}
  {#if hostSetup?.status === "unsupported"}
    {@render callout("error", "This host cannot run the Atlassian CLI yet. Update Solus on the host, then try again.")}
  {:else if hostSetup?.status === "error"}
    {@render callout("error", "Solus could not read the setup from this host.")}
    <div><AtlassianCliAction kind="main" {compact} disabled={isOffline} onclick={() => void mcpStore.cliSetups.reload(serverId)}>Try again</AtlassianCliAction></div>
  {:else}
    {@render busy("Reading the setup…")}
  {/if}
{:else if step === "install"}
  {@const install = setup.install}
  {#if install.state === "downloading"}
    {@const percent = downloadPercent(install.receivedBytes, install.totalBytes)}
    <div class="flex flex-col gap-1.5">
      {#if percent !== null}
        <Progress value={percent} class="h-1.5" aria-label="Download of the Atlassian CLI" />
      {/if}
      <p class="text-chrome-dense tabular-nums text-(--solus-text-secondary)">{downloadText(install.receivedBytes, install.totalBytes)}{percent !== null ? ` · ${percent}%` : ""}</p>
    </div>
    {#if requestError}{@render callout("error", requestError)}{/if}
    {#if ownsCancel}
      <div><AtlassianCliAction kind="quiet" {compact} disabled={isOffline || pending === "cancel"} onclick={() => void mcpStore.cliSetups.cancel(serverId, integrationId)}>Cancel</AtlassianCliAction></div>
    {/if}
  {:else if install.state === "checking"}
    {@render busy("Checking the download…")}
  {:else if install.state === "failed"}
    {@render callout("error", install.message)}
    {#if requestError}{@render callout("error", requestError)}{/if}
    {#if install.reason !== "unsupported"}
      <div><AtlassianCliAction kind="main" {compact} disabled={isOffline || pending === "install"} onclick={() => void mcpStore.cliSetups.start(serverId, integrationId)}>Try again</AtlassianCliAction></div>
    {:else if onUseRovo}
      <div><AtlassianCliAction kind="main" {compact} onclick={onUseRovo}>Use the Rovo MCP server</AtlassianCliAction></div>
    {/if}
  {:else if pending === "install"}
    {@render busy("Starting the download…")}
  {:else if install.state === "waiting"}
    {#if requestError}{@render callout("error", requestError)}{/if}
    <div><AtlassianCliAction kind="main" {compact} disabled={isOffline} onclick={() => void mcpStore.cliSetups.start(serverId, integrationId)}>Install</AtlassianCliAction></div>
  {/if}
{:else if step === "sign-in"}
  {@const signIn = setup.signIn}
  {#if usesApiToken}
    <AtlassianCliTokenForm {serverId} {integrationId} {compact} {isOffline} onUseOAuth={useOAuth} />
  {:else if signIn.state === "finishing"}
    {@render busy("Finishing the sign-in…")}
  {:else}
    {#if pending === "sign-in" || signIn.state === "starting"}
      {@render busy("Starting the sign-in…")}
      {#if signIn.state === "starting" && ownsCancel}
        <div><AtlassianCliAction kind="quiet" {compact} disabled={isOffline} onclick={() => void mcpStore.cliSetups.cancel(serverId, integrationId)}>Cancel</AtlassianCliAction></div>
      {/if}
    {:else if signIn.state === "code"}
      <AtlassianCliCode {serverId} {integrationId} userCode={signIn.userCode} verificationUrl={signIn.verificationUrl} expiresAt={signIn.expiresAt}
        isOpened={hostSetup?.openedCode === signIn.userCode} {compact} {isOffline} {ownsCancel} onUseApiToken={useApiToken} />
    {:else}
      <!-- An expired code needs one action, so it is a warning. A sign-in that the person cancelled needs no message. -->
      {#if signIn.state === "failed" && signIn.reason === "expired"}
        {@render callout("warning", signIn.message)}
      {:else if signIn.state === "failed" && signIn.reason !== "cancelled"}
        {@render callout("error", signIn.message)}
      {/if}
      {#if requestError}{@render callout("error", requestError)}{/if}
      <!-- One row: the action that moves the step on, then the other way to sign in. -->
      <div class="flex flex-wrap items-center gap-2 {compact ? 'flex-row-reverse justify-start' : ''}">
        <AtlassianCliAction kind="main" {compact} disabled={isOffline} onclick={() => void mcpStore.cliSetups.signIn(serverId, integrationId)}>
          {signIn.state === "failed" && signIn.reason === "expired" ? "New code" : signIn.state === "failed" && signIn.reason !== "cancelled" ? "Try again" : "Sign in"}
        </AtlassianCliAction>
        <AtlassianCliAction kind="quiet" {compact} onclick={useApiToken}>Use an API token</AtlassianCliAction>
      </div>
    {/if}
  {/if}
{:else}
  {@const site = setup.site}
  {#if site.state === "choosing"}
    {#if requestError}{@render callout("error", requestError)}{/if}
    <AtlassianCliSitePicker {serverId} {integrationId} sites={site.sites} actionLabel="Continue" {compact} {isOffline} />
  {:else if site.state === "failed"}
    {@render callout("error", site.message)}
    {#if requestError}{@render callout("error", requestError)}{/if}
    <div><AtlassianCliAction kind="main" {compact} disabled={isOffline || pending === "reload-sites"} onclick={() => void mcpStore.cliSetups.reloadSites(serverId, integrationId)}>Try again</AtlassianCliAction></div>
  {:else}
    {@render busy("Reading your sites…")}
  {/if}
{/if}
