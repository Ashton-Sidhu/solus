<script lang="ts">
  import { untrack } from "svelte";
  import {
    FileText as MarkdownIcon,
    AppWindow as HtmlIcon,
    RefreshCw as RefreshIcon,
    Trash2 as TrashIcon,
    Paperclip as ArtifactIcon,
    TriangleAlert as OutdatedIcon,
    Eye as PreviewIcon,
    CodeXml as SourceIcon,
  } from "@lucide/svelte";
  import { prArtifactIsOutdated, type PrArtifact } from "@solus/contracts/pr-artifacts";
  import type { PullRequest } from "../../../contexts/prs/pull-request.svelte";
  import { formatTimeAgoFromTimestamp } from "../../../lib/sessionUtils";
  import { requestInputFocus } from "../../../lib/inputFocus";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../../lib/page-chrome";
  import { toasts } from "../../../lib/toasts";
  import SandboxFrame from "../../artifact/SandboxFrame.svelte";
  import GithubMarkdown from "../../github-markdown/GithubMarkdown.svelte";
  import ActionConfirm from "../../ui/ActionConfirm.svelte";
  import PageEmpty from "../../ui/PageEmpty.svelte";
  import RouteLoadError from "../../ui/RouteLoadError.svelte";
  import { Button } from "../../ui/button";
  import * as Tooltip from "../../ui/tooltip";
  import { Skeleton } from "../../ui/skeleton";
  import { PrArtifactsView } from "./pr-artifacts-view.svelte";

  let { pullRequest, active }: { pullRequest: PullRequest; active: boolean } = $props();

  const view = untrack(() => new PrArtifactsView(pullRequest));
  let hasLoaded = false;
  let confirmDeleteOpen = $state(false);

  $effect(() => {
    if (!active || hasLoaded) return;
    hasLoaded = true;
    untrack(() => void view.load());
  });

  const selected = $derived(view.selected);
  const headSha = $derived(pullRequest.headSha);

  function detailLine(artifact: PrArtifact, isOutdated: boolean): string {
    const updated = artifact.updatedAt ? formatTimeAgoFromTimestamp(Date.parse(artifact.updatedAt)) : null;
    const commit = artifact.commitOid ? `${isOutdated ? "Outdated: describes the older commit" : "Describes the head commit"} ${artifact.commitOid.slice(0, 7)}` : null;
    return [artifact.format === "html" ? "HTML" : "Markdown", artifact.author, updated, commit].filter(Boolean).join(" · ");
  }

  function togglePreview() {
    view.togglePreview();
    requestInputFocus();
  }

  function refresh() {
    void view.load();
    requestInputFocus();
  }

  async function deleteSelected() {
    if (!selected) return;
    const failure = await view.delete(selected);
    if (failure) toasts.error("Couldn't delete the artifact", { description: failure });
  }
</script>

{#snippet action(label: string, Icon: typeof RefreshIcon, onclick: () => void, disabled = false, spinning = false)}
  <Tooltip.Root>
    <Tooltip.Trigger>
      {#snippet child({ props })}
        <Button {...props} type="button" variant="ghost" size="icon-sm" class="{PAGE_PILL_ICON_BTN} cursor-pointer" aria-label={label} {disabled} {onclick}>
          <Icon class="size-4 {spinning ? 'animate-spin motion-reduce:animate-none' : ''}" strokeWidth={1.5} aria-hidden="true" />
        </Button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content side="bottom" value={label} />
  </Tooltip.Root>
{/snippet}

<div class="@container/artifacts flex h-full min-h-0 flex-col text-workspace-chrome" data-testid="pr-artifacts">
  {#if view.loadError && !view.artifacts}
    <RouteLoadError error={view.loadError} compact onRetry={() => void view.load()} />
  {:else if !view.artifacts}
    <div class="flex flex-col gap-3 p-4" role="status" aria-label="Loading artifacts">
      <Skeleton class="h-4 w-48 rounded bg-muted" />
      <Skeleton class="h-4 w-64 rounded bg-muted" />
      <Skeleton class="h-4 w-40 rounded bg-muted" />
    </div>
  {:else if view.artifacts.length === 0}
    <PageEmpty icon={ArtifactIcon} tone="muted" title="This pull request has no artifacts." compact>
      An agent publishes evidence for reviewers as an artifact. To publish a work, open its menu and select Publish to pull request.
      {#snippet actions()}
        <Button type="button" variant="outline" disabled={view.isLoading} onclick={() => void view.load()}>Refresh</Button>
      {/snippet}
    </PageEmpty>
  {:else}
    <header class="shrink-0 px-4 pt-2.5 pb-2">
      <div class="flex h-11 min-w-0 items-center gap-3 pointer-coarse:h-13">
        <div
          class="no-drag no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-full bg-background p-0.5 shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)]"
          role="tablist"
          aria-label="Artifacts"
        >
          {#each view.artifacts as artifact (artifact.number)}
            {@const isSelected = artifact.number === view.selectedNumber}
            {@const isOutdated = prArtifactIsOutdated(artifact, headSha)}
            <Tooltip.Root>
              <Tooltip.Trigger>
                {#snippet child({ props })}
                  <button
                    {...props}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    class="inline-flex h-7 max-w-56 shrink-0 cursor-pointer items-center gap-1.5 overflow-hidden rounded-full px-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:tap-area {isSelected
                      ? 'bg-[var(--wash-2)] font-medium text-foreground'
                      : 'bg-transparent font-normal text-muted-foreground hover:bg-[var(--wash-1)] hover:text-foreground'}"
                    onclick={() => {
                      void view.select(artifact);
                      requestInputFocus();
                    }}
                  >
                    {#if artifact.format === "html"}
                      <HtmlIcon size={14} strokeWidth={1.5} class="shrink-0" aria-hidden="true" />
                    {:else}
                      <MarkdownIcon size={14} strokeWidth={1.5} class="shrink-0" aria-hidden="true" />
                    {/if}
                    <span class="truncate">{artifact.name}</span>
                    {#if isOutdated}
                      <OutdatedIcon size={11} class="shrink-0 text-(--warning)" aria-label="Outdated" />
                    {/if}
                  </button>
                {/snippet}
              </Tooltip.Trigger>
              <Tooltip.Content side="bottom" value={detailLine(artifact, isOutdated)} />
            </Tooltip.Root>
          {/each}
        </div>
        <div class="{PAGE_PILL_GROUP} ml-auto" role="group" aria-label="Artifact actions">
          {#if view.content?.artifact.format === "html" && view.content.artifact.number === selected?.number}
            {#if view.isPreviewing}
              {@render action("Show the HTML source", SourceIcon, togglePreview)}
            {:else}
              {@render action("Run the preview with no network access", PreviewIcon, togglePreview)}
            {/if}
          {/if}
          {@render action("Refresh artifacts", RefreshIcon, refresh, view.isLoading, view.isLoading)}
          {#if selected?.isMine && pullRequest.canWriteGit}
            {@render action("Delete artifact", TrashIcon, () => (confirmDeleteOpen = true), view.isDeleting)}
          {/if}
        </div>
      </div>
    </header>

    <div class="relative min-h-0 flex-1 overflow-y-auto">
      {#if !selected}
        <span class="sr-only" role="status">No artifact is selected.</span>
      {:else if view.contentError}
        <RouteLoadError error={view.contentError} compact onRetry={() => void view.select(selected)} />
      {:else if !view.content}
        <div class="flex flex-col gap-3 p-4" role="status" aria-label="Loading the artifact">
          <Skeleton class="h-4 w-2/3 rounded bg-muted" />
          <Skeleton class="h-4 w-full rounded bg-muted" />
          <Skeleton class="h-4 w-1/2 rounded bg-muted" />
        </div>
      {:else if view.content.artifact.format === "html" && !view.isPreviewing}
        <pre class="m-0 px-4 pt-2 pb-10 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-foreground select-text">{view.content.body}</pre>
      {:else if view.content.artifact.format === "html"}
        {#key `${view.content.artifact.number}:${view.content.artifact.updatedAt}`}
          <SandboxFrame html={view.content.body} isolated lazy={false} expandable={false} fillAvailable />
        {/key}
      {:else}
        <div class="prose max-w-[104ch] px-4 pt-2 pb-10">
          <GithubMarkdown source={view.content.body} />
        </div>
      {/if}
    </div>
  {/if}
</div>

<ActionConfirm
  bind:open={confirmDeleteOpen}
  title="Delete this artifact?"
  description="GitHub removes every version of “{selected?.name ?? ''}” and cannot restore it."
  confirmLabel="Delete artifact"
  onConfirm={() => void deleteSelected()}
/>
