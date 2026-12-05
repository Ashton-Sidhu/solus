<script lang="ts">
  import GithubMarkdown from '../../github-markdown/GithubMarkdown.svelte';
  import type { FileDiffContentsLoader } from "@pierre/diffs";
  import { Clock as ClockIcon } from "@lucide/svelte";
  import type { GuideSection as GuideSectionData, ReviewGuide } from "@solus/contracts/review";
  import type { DiffComment } from "@solus/contracts/types";
  import {
    formatAbsoluteTimestamp,
    formatTimeAgoFromTimestamp,
  } from "../../../lib/sessionUtils";
  import { worktreeDisplayName } from "../../../lib/git-context";
  import { splitPatchByFile, type GuideDiffCommentSave } from "./lib/guide-data";
  import GuideSection from "./GuideSection.svelte";
  import GuideRail from "./GuideRail.svelte";


  let {
    guide,
    patch,
    loadDiffFiles,
    meta,
    onFileJump,
    comments = [],
    onCommentSave,
    onCommentDelete,
    onAsk,
  }: {
    guide: Pick<ReviewGuide, "title" | "summary" | "sections" | "generatedAt">;
    patch: string;
    loadDiffFiles?: FileDiffContentsLoader;
    meta?: { repo?: string; number?: number; baseRef: string; branch: string };
    onFileJump?: (path: string) => void;
    comments?: DiffComment[];
    onCommentSave?: (comment: GuideDiffCommentSave) => void;
    onCommentDelete?: (id: string) => void;
    onAsk?: (section: GuideSectionData) => void;
  } = $props();

  let hasOpenedLowSignal = $state(false);

  const patchByPath = $derived(splitPatchByFile(patch));

  const mainSections = $derived(guide.sections.filter((s) => s.significance !== "low-signal"));
  const lowSignalSections = $derived(guide.sections.filter((s) => s.significance === "low-signal"));
  const generatedTimestamp = $derived(
    guide.generatedAt ? new Date(guide.generatedAt).getTime() : 0,
  );
  const generatedTime = $derived(
    formatTimeAgoFromTimestamp(generatedTimestamp),
  );
  const generatedTitle = $derived(
    formatAbsoluteTimestamp(generatedTimestamp),
  );

  let scrollEl = $state<HTMLElement | null>(null);
  const railItems = $derived(mainSections.map((s) => ({ id: s.id, label: s.title })));
</script>

<div class="text-workspace-chrome @container relative min-h-0 flex-1">
  <GuideRail items={railItems} {scrollEl} />

  <div bind:this={scrollEl} class="h-full overflow-y-auto overscroll-contain">
    {#if guide.sections.length > 0}
      <div class="mx-auto flex w-full max-w-[92rem] flex-col 2xl:max-w-[104rem]">

        <header class="guide-intro border-b border-(--solus-art-border) pt-6 pr-8 pb-10 pl-14">
          <h1 class="text-[1.714em] leading-[1.15] font-medium text-balance text-(--solus-text-primary)">
            {guide.title}
          </h1>

          {#if meta || guide.generatedAt}
            <div
              class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-(--solus-text-tertiary)"
            >
              {#if meta?.repo}
                <span class="font-medium text-(--solus-text-secondary)">{meta.repo}#{meta.number}</span>
                <span class="opacity-50">·</span>
              {/if}
              {#if meta}
                <span class="inline-flex items-center gap-1.5 font-mono text-xs">
                  <span>{meta.baseRef}</span>
                  <span aria-hidden="true">←</span>
                  <span class="font-secondary text-(--solus-text-secondary)">{worktreeDisplayName(meta.branch)}</span>
                </span>
              {/if}
              {#if meta && guide.generatedAt}
                <span class="opacity-50">·</span>
              {/if}
              {#if guide.generatedAt}
                <span
                  class="inline-flex items-center gap-1 tabular-nums"
                  title={generatedTitle ? `Generated ${generatedTitle}` : undefined}
                >
                  <ClockIcon size={12} weight="bold" />
                  Generated {generatedTime ?? "recently"}
                </span>
              {/if}
            </div>
          {/if}

          {#if guide.summary}
            <div class="prose mt-4 max-w-[54rem] text-[length:inherit] text-(--solus-text-secondary)">
              <GithubMarkdown source={guide.summary} policy="local" />
            </div>
          {/if}
        </header>

        <div class="flex flex-col">
          {#each mainSections as section, i (section.id)}
            <GuideSection
              {scrollEl}
              {section}
              {patchByPath}
              {loadDiffFiles}
              {onFileJump}
              {comments}
              {onCommentSave}
              {onCommentDelete}
              {onAsk}
              index={i + 1}
              total={mainSections.length}
            />
          {/each}
        </div>

        {#if lowSignalSections.length > 0}
          <details class="group border-t border-(--solus-art-border)" ontoggle={(event) => { if (event.currentTarget.open) hasOpenedLowSignal = true; }}>
            <summary
              class="flex cursor-pointer list-none items-center gap-1.5 py-3.5 pr-8 pl-14 font-medium text-(--solus-text-tertiary) select-none hover:text-(--solus-text-secondary)"
            >
              <span
                class="inline-block size-1.5 rotate-45 border-r-[1.5px] border-b-[1.5px] border-current transition-transform duration-150 group-open:rotate-[225deg]"
              ></span>
              Low-signal changes ({lowSignalSections.length})
            </summary>
            {#if hasOpenedLowSignal}
            <div class="lowsig-body">
              {#each lowSignalSections as section (section.id)}
                <GuideSection
                  {scrollEl}
                  {section}
                  {patchByPath}
                  {loadDiffFiles}
                  {onFileJump}
                  {comments}
                  {onCommentSave}
                  {onCommentDelete}
                  {onAsk}
                />
              {/each}
            </div>
            {/if}
          </details>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .guide-intro > :global(*) {
    animation: guide-intro-in 0.4s ease-out backwards;
  }
  .guide-intro > :global(*:nth-child(2)) {
    animation-delay: 0.08s;
  }

  details[open] .lowsig-body {
    animation: lowsig-body-in 0.22s ease-out;
  }

  @keyframes guide-intro-in {
    from {
      opacity: 0;
      transform: translateY(0.375rem);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @keyframes lowsig-body-in {
    from {
      opacity: 0;
      transform: translateY(-0.25rem);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .guide-intro > :global(*),
    details[open] .lowsig-body {
      animation: none;
    }
  }
</style>
