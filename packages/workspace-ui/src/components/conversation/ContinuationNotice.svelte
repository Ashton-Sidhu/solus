<script lang="ts">
  import type { Session } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { agentLabel } from "../../lib/agentAvailability";
  import { Button } from "../ui/button";
  import { ArrowUpRight } from "@lucide/svelte";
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
    <div class="prose-callout" data-kind={notice.kind} dir="auto">
      <bdi class="prose-callout-label">{notice.title}</bdi>
      {#if notice.detail || (canDrive && continuation.state !== "continuing")}
      <div class="prose-callout-body">
        <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span class="min-w-0 flex-1 text-pretty text-(--solus-text-secondary)">{notice.detail ?? ""}</span>
          {#if canDrive}
            <span class="flex shrink-0 items-center gap-1">
              {#if continuation.state === "pending"}
                <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.cancel(tabId))}>Keep here</Button>
              {:else if continuation.state === "failed"}
                <Button size="sm" variant="outline" onclick={() => session.continuations.openPicker(tabId)}>Try again</Button>
                <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.dismiss(tabId))}>Dismiss</Button>
              {:else if continuation.state === "continued"}
                {#if reachesTarget}
                  <Button size="sm" variant="outline" onclick={() => session.continuations.openOnTarget(tabId)}>Open on {continuation.targetLabel}<ArrowUpRight size={14} aria-hidden="true" /></Button>
                {/if}
                <Button size="sm" variant="ghost" onclick={() => void act(() => session.continuations.dismiss(tabId))}>Dismiss</Button>
              {/if}
            </span>
          {/if}
        </div>
      </div>
      {/if}
    </div>
  </div>
{/if}
