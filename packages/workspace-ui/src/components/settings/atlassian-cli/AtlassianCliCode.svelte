<script lang="ts">
  /**
   * The wait for the person's approval of the Atlassian CLI's sign-in
   * (docs/plans/atlassian-cli-server.md §6 and §13.3). The person types no
   * code: the link carries it, so the code is one small fact in the text, for
   * a person who wants to see that the request on the page is theirs. The
   * page opens on this device, never on the host. The time left counts down
   * once each second while this is on screen.
   */
  import { onDestroy, untrack } from "svelte";
  import { LoaderCircle } from "@lucide/svelte";
  import { mcpStore } from "../../../contexts/mcp";
  import { copyText } from "../../../lib/toasts";
  import { conversationIsVisible } from "../../conversation/lib/conversation-visibility";
  import AtlassianCliAction from "./AtlassianCliAction.svelte";
  import { Countdown } from "./lib/countdown.svelte";
  import { timeLeftText } from "./lib/cli-setup-steps";

  interface Props {
    serverId: string;
    integrationId: string;
    userCode: string;
    verificationUrl: string;
    /** An ISO-8601 instant. */
    expiresAt: string;
    /** This client opened the page of this code. */
    isOpened: boolean;
    compact?: boolean;
    isOffline?: boolean;
    /** The surface has no Cancel of its own (the connect dialog has one in its footer). */
    ownsCancel?: boolean;
    /** The other way to sign in, as one more link of the line. */
    onUseApiToken?: () => void;
  }

  let { serverId, integrationId, userCode, verificationUrl, expiresAt, isOpened, compact = false, isOffline = false, ownsCancel = true, onUseApiToken }: Props = $props();

  const countdown = new Countdown();
  const onScreen = conversationIsVisible();
  let isCopied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;

  // A card in a conversation that is mounted but hidden has no one to count for.
  $effect(() => {
    const instant = expiresAt;
    if (!onScreen()) return;
    return untrack(() => countdown.start(instant));
  });
  onDestroy(() => { if (copiedTimer) clearTimeout(copiedTimer); });

  async function copyLink() {
    if (!(await copyText(verificationUrl))) return;
    isCopied = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { isCopied = false; }, 2000);
  }
</script>

{#if isOpened}
  <p role="status" class="flex items-center gap-2 text-(--solus-text-secondary)">
    <LoaderCircle size={14} class="shrink-0 animate-spin motion-reduce:animate-none" />Waiting for your approval…
  </p>
{:else}
  <div><AtlassianCliAction kind="main" {compact} onclick={() => void mcpStore.cliSetups.openCodePage(serverId)}>Open Atlassian</AtlassianCliAction></div>
{/if}
<!-- The person types no code: the link carries it. The page shows it, so they can see that the request is theirs. -->
<p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-chrome-dense text-(--solus-text-secondary)">
  <span>Code <code class="font-mono text-foreground select-all">{userCode}</code></span>
  <span class="tabular-nums">Expires in {timeLeftText(countdown.seconds)}</span>
  {#if isOpened}
    <button type="button" class="rounded text-(--solus-accent) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" onclick={() => void mcpStore.cliSetups.openCodePage(serverId)}>Reopen</button>
  {/if}
  <button type="button" class="rounded text-(--solus-accent) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" onclick={() => void copyLink()}>{isCopied ? "Copied" : "Copy link"}</button>
  {#if onUseApiToken}
    <button type="button" class="rounded text-(--solus-accent) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" onclick={onUseApiToken}>Use an API token</button>
  {/if}
</p>
{#if ownsCancel}
  <div><AtlassianCliAction kind="quiet" {compact} disabled={isOffline} onclick={() => void mcpStore.cliSetups.cancel(serverId, integrationId)}>Cancel</AtlassianCliAction></div>
{/if}
