<script lang="ts">
  /** The notice above the composer for a session's continuation on another
   *  host (docs/plans/continue-on-another-host.md decisions 6 and 9): waiting
   *  for the turn to end, running with its step, or failed with why. A
   *  `continued` one shows only when this device does not reach the target;
   *  else the tab follows the session there. */
  import { LoaderCircle as SpinnerIcon, Server as HostIcon, TriangleAlert as WarningIcon } from "@lucide/svelte";
  import type { Session } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { agentLabel } from "../../lib/agentAvailability";
  import { Button } from "../ui/button";
  import { continuationNoticeText } from "../servers/lib/continue-on-host";
  import { knownHostLabel } from "./lib/session-sync-view";

  interface Props {
    sess: Session;
    tabId: string;
  }
  let { sess, tabId }: Props = $props();

  const session = getWorkspaceContext();
  const continuation = $derived(session.continuations.continuationFor(tabId));
  const canDrive = $derived(canDriveSession(runHost(sess.run), sess.id, "drive.prompt"));
  const text = $derived(continuationNoticeText(continuation, {
    sourceHost: knownHostLabel(runHost(sess.run)) ?? "this host",
    provider: agentLabel(sess.run.provider ?? "claude-code"),
    reachesTarget: !!continuation && session.continuations.reaches(continuation.targetHostId),
  }));
  const isFailed = $derived(continuation?.state === "failed");

  async function act(action: () => Promise<void | boolean>): Promise<void> {
    await action();
    requestInputFocus({ tabId });
  }
</script>

{#if continuation && text}
  <div
    role="status"
    aria-live="polite"
    data-testid="continuation-notice"
    class="my-1 flex min-w-0 items-center gap-2.5 rounded-xl border border-(--solus-container-border) bg-(--solus-popover-bg) px-3 py-2 text-workspace-chrome"
  >
    {#if isFailed}
      <WarningIcon size={16} class="shrink-0 text-destructive" aria-hidden="true" />
    {:else if continuation.state === "continuing"}
      <SpinnerIcon size={16} class="shrink-0 animate-spin text-(--solus-text-tertiary) motion-reduce:animate-none" aria-hidden="true" />
    {:else}
      <HostIcon size={16} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
    {/if}
    <span class="min-w-0 flex-1 text-pretty text-(--solus-text-secondary)">{text}</span>
    {#if canDrive}
      <div class="flex shrink-0 items-center gap-1">
        {#if continuation.state === "pending"}
          <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.cancel(tabId))}>Keep it here</Button>
        {:else if continuation.state === "failed"}
          <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.dismiss(tabId))}>Dismiss</Button>
          <Button size="sm" variant="outline" onclick={() => void act(() => session.continuations.tryAgain(tabId))}>Try again</Button>
        {:else if continuation.state === "continued" && !session.continuations.reaches(continuation.targetHostId)}
          <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.dismiss(tabId))}>Dismiss</Button>
        {/if}
      </div>
    {/if}
  </div>
{/if}
