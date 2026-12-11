<script lang="ts">
  import { hostPathBaseName } from "@solus/contracts/host-path";
  import { mount, unmount, onMount, untrack } from "svelte";
  import {
    FileDiff,
    type DiffLineAnnotation,
    type FileDiffContentsLoader,
    type HunkSeparators,
    type SelectedLineRange,
    type SelectionSide,
  } from "@pierre/diffs";
  import type { DiffComment } from "@solus/contracts/types";
  import { getSettingsContext } from "../../../contexts";
  import { parsePatchMetadata } from "../../../lib/pierre-diff";
  import { diffRenderOptions } from "../../../lib/pierre-diff/options";
  import {
    detectMovedBlocks,
    type DiffMoveAnalysis,
  } from "../../../lib/diff-moves";
  import { decorateMovedLines } from "../../../lib/diff-move-highlight";
  import {
    analyzeDiffNoise,
    collapseFormatOnlyHunks,
    diffNoiseLabel,
  } from "../../../lib/diff-noise";
  import {
    getDiffWorkerPool,
    isDiffWorkerPoolReady,
    onDiffWorkerPoolReady,
    setDiffWorkerPoolTheme,
  } from "../../../lib/diff-worker-pool";
  import { CommentComposer } from "../../ui/comment-composer";
  import DiffInlineComment from "../../diff/DiffInlineComment.svelte";
  import { Button } from "../../ui/button";
  import { InlineCommentDraft } from "../../diff/diff-comment-draft.store.svelte";
  import type { GuideDiffCommentSave } from "./lib/guide-data";

  type AnnotationMeta =
    | { kind: "comment"; comment: DiffComment }
    | { kind: "draft" };

  const DRAFT_META = { kind: "draft" } satisfies AnnotationMeta;

  let {
    patch,
    filePath,
    loadDiffFiles,
    comments = [],
    onSaveComment,
    onDeleteComment,
    moveAnalysis: sharedMoveAnalysis,
    hunkSeparators = "line-info-basic",
  }: {
    patch: string;
    filePath: string;
    loadDiffFiles?: FileDiffContentsLoader;
    comments?: DiffComment[];
    onSaveComment?: (comment: GuideDiffCommentSave) => void;
    onDeleteComment?: (id: string) => void;
    moveAnalysis?: DiffMoveAnalysis;
    hunkSeparators?: Exclude<HunkSeparators, "custom">;
  } = $props();

  const theme = getSettingsContext();
  const commentsEnabled = $derived(!!onSaveComment);

  let container: HTMLDivElement | undefined = $state();
  let draftFormWrapper: HTMLDivElement | null = $state(null);
  let workerPoolReady = $state(isDiffWorkerPoolReady());

  let fileInstance: FileDiff<AnnotationMeta> | null = null;
  let mountedComments: ReturnType<typeof mount>[] = [];

  const draft = new InlineCommentDraft();

  const fileDiffMeta = $derived(parsePatchMetadata(patch));
  const analyzedFiles = $derived(fileDiffMeta ? [fileDiffMeta] : []);
  const localMoveAnalysis = $derived(detectMovedBlocks(analyzedFiles));
  const moveAnalysis = $derived(sharedMoveAnalysis ?? localMoveAnalysis);
  const noiseAnalysis = $derived(
    fileDiffMeta
      ? analyzeDiffNoise(fileDiffMeta)
      : null,
  );
  const movedSummary = $derived(moveAnalysis.byFile.get(filePath));
  const autoCollapse = $derived(
    noiseAnalysis?.autoCollapse === true ||
      movedSummary?.allChangesMovedUnchanged === true,
  );
  let expanded = $state(false);
  let formatExpanded = $state(false);
  let previousMetadata = untrack(() => fileDiffMeta);
  const formatOnlyCollapsed = $derived(
    !!fileDiffMeta &&
      !formatExpanded &&
      !(autoCollapse && expanded) &&
      (noiseAnalysis?.formatOnlyHunks.length ?? 0) > 0 &&
      (noiseAnalysis?.formatOnlyHunks.length ?? 0) < fileDiffMeta.hunks.length,
  );
  const displayFileDiffMeta = $derived(
    fileDiffMeta && formatOnlyCollapsed
      ? collapseFormatOnlyHunks(fileDiffMeta)
      : fileDiffMeta,
  );
  const formatSummary = $derived(
    noiseAnalysis
      ? `${noiseAnalysis.formatOnlyLineCount.toLocaleString()} line${noiseAnalysis.formatOnlyLineCount === 1 ? "" : "s"} · format-only · collapsed · unreviewed`
      : "",
  );

  const collapsedSummary = $derived.by(() => {
    if (noiseAnalysis?.kind) {
      return `${hostPathBaseName(filePath) || filePath} · ${diffNoiseLabel(noiseAnalysis)} · unreviewed`;
    }
    if (movedSummary?.allChangesMovedUnchanged) {
      const count = movedSummary.unchangedMovedLines;
      return `${hostPathBaseName(filePath) || filePath} · ${count.toLocaleString()} line${count === 1 ? "" : "s"} · moved (unchanged) · collapsed · unreviewed`;
    }
    return "";
  });

  function mapSide(side: SelectionSide | undefined): "old" | "new" {
    return side === "deletions" ? "old" : "new";
  }

  function annotationSide(side: "old" | "new"): SelectionSide {
    return side === "old" ? "deletions" : "additions";
  }

  function buildAnnotations(): DiffLineAnnotation<AnnotationMeta>[] {
    if (!commentsEnabled) return [];
    const out: DiffLineAnnotation<AnnotationMeta>[] = comments
      .filter((c) => c.id !== draft.editingCommentId)
      .map(
        (c) =>
          ({
            side: annotationSide(c.side),
            lineNumber: c.endLine,
            metadata: { kind: "comment", comment: c } satisfies AnnotationMeta,
          } satisfies DiffLineAnnotation<AnnotationMeta>),
      );
    if (draft.range) {
      out.push({
        side: annotationSide(draft.range.side),
        lineNumber: draft.range.endLine,
        metadata: DRAFT_META,
      });
    }
    return out;
  }

  function unmountComments() {
    mountedComments.forEach((i) => unmount(i));
    mountedComments = [];
  }

  function renderDiff() {
    if (!fileInstance || !container || !displayFileDiffMeta) return;
    unmountComments();
    try {
      fileInstance.render({
        fileDiff: displayFileDiffMeta,
        containerWrapper: container,
        lineAnnotations: buildAnnotations(),
      });
    } catch {
    }
  }

  function buildDiffOptions() {
    const base = diffRenderOptions({
      isDark: theme.isDark,
      hunkSeparators,
      loadDiffFiles,
      onPostRender: (node: HTMLElement) => {
        decorateMovedLines(
          [{ id: filePath, element: node }],
          moveAnalysis,
          "unified",
        );
      },
    });
    if (!commentsEnabled) return base;
    return {
      ...base,
      lineHoverHighlight: "number" as const,
      enableLineSelection: true,
      enableGutterUtility: true,
      renderAnnotation: (annotation: DiffLineAnnotation<AnnotationMeta>) => {
        if (annotation.metadata?.kind === "draft") {
          return draftFormWrapper ?? document.createElement("div");
        }
        if (annotation.metadata?.kind !== "comment") return undefined;
        const target = document.createElement("div");
        const instance = mount(DiffInlineComment, {
          target,
          props: {
            comment: annotation.metadata.comment,
            sendsWith: "review",
            onEdit: handleEditComment,
            onDelete: handleDeleteComment,
          },
        });
        mountedComments.push(instance);
        return target;
      },
      onGutterUtilityClick: (range: SelectedLineRange) => {
        openDraftForRange(range.start, range.end, mapSide(range.side));
      },
      onLineSelected: (range: SelectedLineRange | null) => {
        if (range)
          openDraftForRange(range.start, range.end, mapSide(range.side));
      },
    };
  }

  function openDraftForRange(start: number, end: number, side: "old" | "new") {
    const sameDraft = draft.range !== null && draft.editingCommentId === null;
    draft.range = {
      startLine: Math.min(start, end),
      endLine: Math.max(start, end),
      side,
    };
    if (!sameDraft) {
      draft.editingCommentId = null;
      draft.value = "";
    }
  }

  function resetDraft() {
    draft.clear();
    fileInstance?.setSelectedLines(null);
  }

  function handleDraftSave(text: string) {
    if (!onSaveComment || !draft.range) return;
    const save: GuideDiffCommentSave = {
      id: draft.editingCommentId ?? undefined,
      filePath,
      startLine: draft.range.startLine,
      endLine: draft.range.endLine,
      side: draft.range.side,
      selectedCode: "",
      comment: text,
    };
    resetDraft();
    onSaveComment(save);
  }

  function handleEditComment(c: DiffComment) {
    draft.editingCommentId = c.id;
    draft.range = {
      startLine: c.startLine,
      endLine: c.endLine,
      side: c.side,
    };
    draft.value = c.comment;
  }

  function handleDeleteComment(id: string) {
    onDeleteComment?.(id);
  }

  onMount(() => {
    return onDiffWorkerPoolReady(() => {
      workerPoolReady = true;
    });
  });

  $effect(() => {
    if (fileDiffMeta !== previousMetadata) {
      previousMetadata = fileDiffMeta;
      expanded = false;
      formatExpanded = false;
    }
    if (!container || !workerPoolReady) return;
    void fileDiffMeta;
    void displayFileDiffMeta;
    void comments;
    void draft.range;
    void draft.editingCommentId;

    if (!fileDiffMeta || (autoCollapse && !expanded)) {
      unmountComments();
      fileInstance?.cleanUp();
      fileInstance = null;
      return;
    }

    fileInstance ??= new FileDiff<AnnotationMeta>(
      buildDiffOptions(),
      getDiffWorkerPool(),
    );
    renderDiff();
  });

  $effect(() => {
    const themeType = theme.isDark ? "dark" : "light";
    void setDiffWorkerPoolTheme(theme.isDark);
    fileInstance?.setThemeType(themeType);
  });

  $effect(() => () => {
    unmountComments();
    fileInstance?.cleanUp();
    fileInstance = null;
  });
</script>

<Button
  type="button"
  variant="ghost"
  class="flex min-h-10 w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-(--solus-accent) transition-[background-color,scale] duration-150 hover:bg-(--solus-surface-hover) active:scale-[0.96] {autoCollapse &&
  !expanded
    ? ''
    : 'hidden'}"
  aria-label={`Expand ${collapsedSummary}`}
  onclick={() => (expanded = true)}
>
  <span
    class="inline-block size-1.5 shrink-0 rotate-45 border-r-[1.5px] border-b-[1.5px] border-current"
  ></span>
  <span class="min-w-0 flex-1 truncate">{collapsedSummary}</span>
</Button>
<Button
  type="button"
  variant="ghost"
  class="flex min-h-10 w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-(--solus-accent) transition-[background-color,scale] duration-150 hover:bg-(--solus-surface-hover) active:scale-[0.96] {formatOnlyCollapsed &&
  (!autoCollapse || expanded)
    ? ''
    : 'hidden'}"
  aria-label={`Expand ${formatSummary}`}
  onclick={() => (formatExpanded = true)}
>
  <span
    class="inline-block size-1.5 shrink-0 rotate-45 border-r-[1.5px] border-b-[1.5px] border-current"
  ></span>
  <span class="min-w-0 flex-1 truncate">{formatSummary}</span>
</Button>
<div
  bind:this={container}
  class:hidden={autoCollapse && !expanded}
  class="pierre-diff-host overflow-hidden"
></div>

<div bind:this={draftFormWrapper} class="solus-inline-draft-portal">
  {#if draft.range}
    <CommentComposer
      onSave={handleDraftSave}
      onCancel={resetDraft}
      anchorLabel={draft.rangeLabel}
      initialValue={draft.value}
      onFormValueChange={(v) => (draft.value = v)}
      placeholder="What should change here?"
      submitLabel="Add comment"
      surface="embedded"
      editorClass="min-h-16 rounded-lg border border-input bg-background px-2.5 py-1 shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/24 dark:bg-input/32 [&_.cm-content]:![font-weight:400]"
    />
  {/if}
</div>

<style>
  .pierre-diff-host {
    --diffs-font-family: var(--solus-code-font-family);
    --diffs-font-size: var(--solus-code-font-size, 0.75rem);
    --diffs-line-height: calc(var(--solus-code-font-size, 0.75rem) * 1.6);
  }
  .pierre-diff-host :global(diffs-component) {
    display: block;
  }

  :global(.solus-inline-draft-portal) {
    display: none;
  }

  :global([data-annotation-slot] > .solus-inline-draft-portal) {
    display: block;
    padding: 0.5rem 0.75rem 0.625rem;
  }
</style>
