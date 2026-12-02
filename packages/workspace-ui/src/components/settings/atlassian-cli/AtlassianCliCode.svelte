<script lang="ts">
  /**
   * The sign-in code of the Atlassian CLI (docs/plans/atlassian-cli-server.md
   * §6 and §13.3): the person makes sure that Atlassian shows the same code,
   * then approves. The page opens on this device, never on the host. The time
   * left counts down once each second while this is on screen.
   */
  import { onDestroy, untrack } from "svelte";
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
  }

  let { serverId, integrationId, userCode, verificationUrl, expiresAt, isOpened, compact = false, isOffline = false }: Props = $props();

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

<p class="text-pretty text-(--solus-text-secondary)">{isOpened ? "Solus opened Atlassian in your browser." : "Open Atlassian in your browser."} Make sure that it shows this code, then approve.</p>
<p class="m-0 rounded-lg bg-muted px-4 py-3.5 text-center">
  <span class="sr-only">Sign-in code</span>
  <code class="font-mono text-2xl font-medium tracking-[0.12em] break-all text-foreground select-all">{userCode}</code>
</p>
<p class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-chrome-dense text-(--solus-text-secondary)">
  <span role="status">Waiting for your approval</span>
  <span class="tabular-nums">Expires in {timeLeftText(countdown.seconds)}</span>
</p>
<div class="flex flex-wrap items-center gap-2 {compact ? 'flex-row-reverse justify-start' : ''}">
  <AtlassianCliAction kind={isOpened ? "plain" : "main"} {compact} onclick={() => void mcpStore.cliSetups.openCodePage(serverId)}>{isOpened ? "Open again" : "Open Atlassian"}</AtlassianCliAction>
  <AtlassianCliAction {compact} onclick={() => void copyLink()}>{isCopied ? "Link copied" : "Copy link"}</AtlassianCliAction>
  <AtlassianCliAction kind="quiet" {compact} disabled={isOffline} onclick={() => void mcpStore.cliSetups.cancel(serverId, integrationId)}>Cancel</AtlassianCliAction>
</div>
