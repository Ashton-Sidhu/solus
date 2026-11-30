<script lang="ts">
  /** The notice above the composer for a session's continuation on another
   *  host (docs/plans/continue-on-another-host.md decisions 6 and 9): a prose
   *  callout with one line and its buttons. A `continued` one shows while the
   *  tab is still on the source host; Open follows the session when this
   *  device reaches the target. */
  import type { Session } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { agentLabel } from "../../lib/agentAvailability";
  import { Button } from "../ui/button";
  import MarkdownAlert from "../ui/MarkdownAlert.svelte";
  import { continuationNotice } from "../servers/lib/continue-on-host";
  import { knownHostLabel } from "./lib/session-sync-view";

  interface Props {
    sess: Session;
    tabId: string;
  }
  let { sess, tabId }: Props = $props();

  const session = getWorkspaceContext();
  const continuation = $derived(session.continuations.continuationFor(tabId));
  const canDrive = $derived(canDriveSession(runHost(sess.run), sess.id, "drive.prompt"));
  const notice = $derived(continuationNotice(continuation, {
    sourceHost: knownHostLabel(runHost(sess.run)) ?? "This host",
    provider: agentLabel(sess.run.provider ?? "claude-code"),
  }));
  const reachesTarget = $derived(!!continuation && session.continuations.reaches(continuation.targetHostId));

  async function act(action: () => Promise<void | boolean> | void): Promise<void> {
    await action();
    requestInputFocus({ tabId });
  }
</script>

{#if continuation && notice}
  <div class="my-1 text-workspace-chrome" role="status" aria-live="polite" data-testid="continuation-notice">
    <MarkdownAlert alertType={notice.kind}>
      {#snippet content()}
        <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span class="min-w-0 flex-1 text-pretty">{notice.text}</span>
          {#if canDrive}
            <span class="flex shrink-0 items-center gap-1">
              {#if continuation.state === "pending"}
                <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.cancel(tabId))}>Keep here</Button>
              {:else if continuation.state === "failed"}
                <Button size="sm" variant="outline" onclick={() => void act(() => session.continuations.tryAgain(tabId))}>Try again</Button>
                <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.dismiss(tabId))}>Dismiss</Button>
              {:else if continuation.state === "continued"}
                {#if reachesTarget}
                  <Button size="sm" variant="outline" onclick={() => session.continuations.openOnTarget(tabId)}>Open on {continuation.targetLabel}</Button>
                {/if}
                <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.dismiss(tabId))}>Dismiss</Button>
              {/if}
            </span>
          {/if}
        </div>
      {/snippet}
    </MarkdownAlert>
  </div>
{/if}
