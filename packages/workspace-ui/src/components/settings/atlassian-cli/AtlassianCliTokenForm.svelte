<script lang="ts">
  /**
   * The API token sign-in of the Atlassian CLI server, the fallback for the
   * code (docs/plans/atlassian-cli-server.md §6): the token, the email of the
   * account, and the site. The three go to the host in one call. The token
   * field is cleared for that call, and it comes back only when the host
   * refuses the values.
   */
  import { tick } from "svelte";
  import { Input } from "../../ui/input";
  import MarkdownAlert from "../../ui/MarkdownAlert.svelte";
  import { mcpStore } from "../../../contexts/mcp";
  import AtlassianCliAction from "./AtlassianCliAction.svelte";
  import { ATLASSIAN_API_TOKENS_URL, apiTokenEmailProblem } from "./lib/cli-setup-steps";

  interface Props {
    serverId: string;
    integrationId: string;
    compact?: boolean;
    isOffline?: boolean;
    onUseOAuth: () => void;
  }

  let { serverId, integrationId, compact = false, isOffline = false, onUseOAuth }: Props = $props();

  let token = $state("");
  let email = $state("");
  let site = $state("");
  let emailProblem = $state<string | null>(null);
  let emailEl = $state<HTMLInputElement | null>(null);
  let tokenEl = $state<HTMLInputElement | null>(null);

  const hostSetup = $derived(mcpStore.cliSetups.states.get(serverId));
  const isChecking = $derived(hostSetup?.pending === "api-token");
  const idPrefix = $derived(`atlassian-cli-token-${integrationId}`);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    emailProblem = apiTokenEmailProblem(email);
    if (emailProblem) {
      await tick();
      emailEl?.focus();
      return;
    }
    const typed = token;
    token = "";
    if (await mcpStore.cliSetups.submitApiToken(serverId, integrationId, { email, token: typed, site })) return;
    token = typed;
    await tick();
    tokenEl?.focus();
  }
</script>

{#snippet failure()}<p class="m-0 break-words text-pretty">{hostSetup?.error}</p>{/snippet}

<form class="flex min-w-0 flex-col gap-3" onsubmit={submit}>
  <p class="text-pretty text-(--solus-text-secondary)">Solus opened the API tokens page at Atlassian. Create a token, copy it, and paste it here.</p>
  <div class="flex flex-col gap-1.5">
    <label for="{idPrefix}-token" class={compact ? "text-transcript-meta text-(--muted-foreground)" : "text-workspace-chrome font-medium text-foreground"}>API token</label>
    <!-- svelte-ignore a11y_autofocus -->
    <Input id="{idPrefix}-token" type="password" bind:value={token} bind:ref={tokenEl} autofocus autocomplete="off" spellcheck={false} dictation={false}
      disabled={isOffline || isChecking} class="h-8 min-w-0 text-workspace-chrome" />
  </div>
  <div class="flex flex-col gap-1.5">
    <label for="{idPrefix}-email" class={compact ? "text-transcript-meta text-(--muted-foreground)" : "text-workspace-chrome font-medium text-foreground"}>Email</label>
    <Input id="{idPrefix}-email" type="email" bind:value={email} bind:ref={emailEl} autocomplete="off" spellcheck={false} dictation={false}
      disabled={isOffline || isChecking} class="h-8 min-w-0 text-workspace-chrome" aria-invalid={emailProblem ? true : undefined}
      aria-describedby={emailProblem ? `${idPrefix}-email-problem` : undefined} oninput={() => { emailProblem = null; }} />
    {#if emailProblem}
      <p id="{idPrefix}-email-problem" role="alert" class="break-words text-chrome-dense text-(--solus-status-error)">{emailProblem}</p>
    {/if}
  </div>
  <div class="flex flex-col gap-1.5">
    <label for="{idPrefix}-site" class={compact ? "text-transcript-meta text-(--muted-foreground)" : "text-workspace-chrome font-medium text-foreground"}>Site</label>
    <Input id="{idPrefix}-site" type="text" bind:value={site} placeholder="acme.atlassian.net" autocomplete="off" spellcheck={false} dictation={false}
      disabled={isOffline || isChecking} class="h-8 min-w-0 text-workspace-chrome" />
  </div>
  {#if hostSetup?.error}
    <div role="alert"><MarkdownAlert alertType="error" content={failure} /></div>
  {/if}
  <div class="flex flex-wrap items-center gap-2 {compact ? 'flex-row-reverse justify-start' : ''}">
    <AtlassianCliAction kind="main" type="submit" {compact} disabled={isOffline || isChecking || !token.trim() || !email.trim() || !site.trim()}>{isChecking ? "Checking…" : "Connect"}</AtlassianCliAction>
    <AtlassianCliAction {compact} onclick={() => void mcpStore.integrations.openInBrowser(ATLASSIAN_API_TOKENS_URL)}>Open again</AtlassianCliAction>
  </div>
  <p class="text-chrome-dense">
    <button type="button" class="rounded text-(--solus-accent) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 pointer-coarse:min-h-11"
      disabled={isChecking} onclick={onUseOAuth}>Use OAuth instead</button>
  </p>
</form>
