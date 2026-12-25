<script lang="ts">
  import { Eye as WatchingIcon } from "@lucide/svelte";
  import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { sessionArtifactsStore } from "../../contexts/sessions/session-artifacts.store.svelte";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import { openArtifact } from "../session/artifacts/lib/artifact-open";
  import { watchRefusal } from "./lib/pull-request-card";

  let { link, tabId }: { link: SessionPullRequestLink; tabId: string } = $props();

  const session = getWorkspaceContext();
  const serverId = $derived(runHost(session.sessionFor(tabId)?.run));
  const canStop = $derived(canDriveSession(serverId, link.sessionId, "edit"));
  const title = $derived(link.snapshot?.title ?? link.title);
  let isStopping = $state(false);

  async function stopWatching(): Promise<void> {
    if (isStopping) return;
    isStopping = true;
    try {
      const refusal = watchRefusal(await sessionArtifactsStore.setPullRequestWatch(link, false));
      if (refusal) toasts.error("Couldn't stop watching the pull request", { description: refusal });
    } catch (error) {
      toasts.error("Couldn't stop watching the pull request", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      isStopping = false;
      requestInputFocus({ tabId });
    }
  }
</script>

<li class="grid grid-cols-[0.875rem_minmax(0,1fr)_auto] items-center gap-x-2 text-(length:--text-activity-label) leading-5" data-testid="background-work-pull-request">
  <WatchingIcon class="size-3.5 text-muted-foreground" aria-label="Watched pull request" />
  <button
    type="button"
    class="flex min-w-0 cursor-pointer items-baseline gap-1.5 overflow-hidden rounded-sm text-left text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    title={`${link.repository}#${link.number}`}
    onclick={() => openArtifact(session, { kind: "pull-request", link }, link.sessionId, serverId)}
  >
    <span class="shrink-0 font-mono text-(length:--text-tool-step) text-muted-foreground tabular-nums">#{link.number}</span>
    <span class="truncate">{title}</span>
  </button>
  {#if canStop}
    <Button
      variant="ghost"
      size="xs"
      class="h-5 px-1.5 text-muted-foreground hover:text-foreground"
      disabled={isStopping}
      onclick={stopWatching}
      data-testid="background-work-stop-watching"
    >
      {isStopping ? "Stopping…" : "Stop watching"}
    </Button>
  {/if}
</li>
