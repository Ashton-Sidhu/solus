<script lang="ts">
  import ArtifactView from "../artifact/ArtifactView.svelte";
  import type { ArtifactVersions } from "../artifact/ArtifactRail.svelte";
  import HtmlBlock from "./HtmlBlock.svelte";
  import { getHtmlBlockOrigin } from "./lib/html-block-origin";
  import type { ArtifactRevision } from "./lib/artifact-revisions";
  import { frameHeightReporter } from "../artifact/lib/artifact-view";
  import { getSurfaceContext } from "../../contexts";
  import { loadArtifactHtml, worksArtifactHtmlSources } from "../../contexts/workspace/artifact-history";

  let { revision, showRail = true, versions }: {
    revision: ArtifactRevision;
    showRail?: boolean;
    versions?: ArtifactVersions;
  } = $props();
  const origin = getHtmlBlockOrigin();
  const surface = getSurfaceContext();
  const heightKey = $derived(revision.workRef?.contentVersion ? `work:${revision.workRef.workId}:${revision.workRef.contentVersion}` : undefined);
  const pendingHtml = $derived(revision.pendingHtml?.artifact?.historyHtml);
  const storedSizes = $derived.by(() => {
    const ref = revision.workRef;
    if (!ref?.contentVersion) return undefined;
    const { workId, contentVersion } = ref;
    const heights = ref.layout?.heights ?? [];
    const report = frameHeightReporter(heights, async (width, height) => {
      const workspace = surface.workspace;
      const tabId = origin?.().tabId;
      const sessionId = tabId ? workspace?.sessionFor(tabId)?.id : undefined;
      if (workspace && tabId && sessionId) await workspace.apiFor(tabId).artifactFrameHeightReport({ sessionId, workId, contentVersion, width, height });
    });
    return { heights, report };
  });

  const loadHtml = $derived.by(() => {
    const message = revision.pendingHtml;
    if (!message || !pendingHtml) return undefined;
    return () => loadArtifactHtml(message, worksArtifactHtmlSources(surface.worksStore));
  });
</script>

{#key revision.messageId}
  {#if pendingHtml?.error}
    <div class="py-2 text-sm text-(--muted-foreground)" role="alert">
      {pendingHtml.error}
      <button type="button" class="text-workspace-chrome underline" onclick={loadHtml}>Try again</button>
    </div>
  {:else if revision.workRef}
    <ArtifactView artifact={{ kind: "html", html: revision.html }} {loadHtml} workRef={revision.workRef} {showRail} {versions} {heightKey} {storedSizes} tabId={origin?.().tabId} linkContext={origin?.().linkContext} skipMotion />
  {:else}
    <HtmlBlock html={revision.html} />
  {/if}
{/key}
