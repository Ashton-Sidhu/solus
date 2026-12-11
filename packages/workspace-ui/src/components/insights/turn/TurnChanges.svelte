<script lang="ts">
  import type { FileDiffContentsLoader, FileDiffMetadata } from "@pierre/diffs";
  import { getSettingsContext } from "../../../contexts";
  import { collectBinaryFiles } from "../../../lib/diff-state.svelte";
  import { diffViewPreferences } from "../../../lib/diff-view-preferences.svelte";
  import { InlineCommentDraft, setInlineCommentDraft } from "../../diff/diff-comment-draft.store.svelte";
  import DiffStream from "../../diff/DiffStream.svelte";
  import ContentSkeleton from "../../ui/ContentSkeleton.svelte";
  import type { TurnChangeReading } from "../insights.store.svelte";

  interface Props {
    change: TurnChangeReading | null;
    files: FileDiffMetadata[];
    isLive: boolean;
    loadFiles: FileDiffContentsLoader | undefined;
  }

  let { change, files, isLive, loadFiles }: Props = $props();

  const theme = getSettingsContext();
  setInlineCommentDraft(new InlineCommentDraft());

  const SPLIT_MIN_WIDTH = 640;
  let width = $state(0);
  let stream = $state<ReturnType<typeof DiffStream> | null>(null);

  const patch = $derived(change?.status === "ready" ? change.patch : "");
  const binary = $derived(collectBinaryFiles(patch));
  const emptyText = $derived.by(() => {
    if (isLive) return "Git records the change when the turn ends.";
    if (!change) return "This turn has no recorded change.";
    if (change.status === "elsewhere") return `This turn ran on ${change.host}. Git recorded its change there.`;
    if (change.status === "missing") return "Git did not record this turn's change.";
    if (change.status === "failed") return "The change could not be read from the host.";
    return "This turn changed no files.";
  });
  const diffStyle = $derived(width >= SPLIT_MIN_WIDTH ? diffViewPreferences.diffStyle : "unified");

  const nothing = () => {};

  export function scrollToFile(path: string): void {
    stream?.scrollToFile(path);
  }

  export function setAllCollapsed(collapsed: boolean): void {
    stream?.setAllCollapsed(collapsed);
  }
</script>

<div class="relative min-h-0 flex-1" bind:clientWidth={width}>
  {#if files.length > 0}
    <DiffStream
      bind:this={stream}
      panelWidth={width}
      fileDiffs={files}
      loadDiffFiles={loadFiles}
      isBinaryFile={(path) => binary.paths.has(path) || binary.hasGitBinaryPatch}
      isDark={theme.isDark}
      {diffStyle}
      tokenHighlight={diffViewPreferences.tokenHighlight}
      comments={[]}
      commentsSendWith="message"
      commentingDisabled
      reviewThreads={[]}
      onDraftSave={nothing}
      onDraftCancel={nothing}
      onDraftValueChange={nothing}
      canOpenFileActions={false}
      onFileActions={nothing}
      canOpenConfiguredEditor={false}
      onOpenInEditor={nothing}
      onLineRange={nothing}
      onEditComment={nothing}
      onDeleteComment={nothing}
    />
  {:else if change?.status === "loading" && !isLive}
    <ContentSkeleton label="Reading the change" />
  {:else}
    <p class="py-16 text-center text-insights-table text-muted-foreground" role="status">{emptyText}</p>
  {/if}
</div>
