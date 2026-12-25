<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    BookmarkPlus as SaveArtifactIcon,
    Code as CodeIcon,
    Download as DownloadIcon,
    PanelRight as PanelRightIcon,
  } from "@lucide/svelte";
  import { getSurfaceContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import ArtifactRail from "../artifact/ArtifactRail.svelte";
  import SandboxFrame from "../artifact/SandboxFrame.svelte";
  import HtmlBlockBuilding from "./HtmlBlockBuilding.svelte";
  import { frameHeightReporter } from "../artifact/lib/artifact-view";
  import { getReplyFrameMessage, replyFrameLayoutOf } from "./lib/reply-frame-layout";
  import { downloadPayload } from "../work/lib/work-export";
  import { htmlBlockFileName } from "./lib/html-block";
  import { getHtmlBlockOrigin } from "./lib/html-block-origin";
  import { HtmlWithLocalImages } from "./lib/html-local-images.svelte";
  import { getMarkdownImageContext } from "./lib/markdown-image";
  import { findableVisual } from "./lib/find-highlight";

  interface Props {
    html: string;
    continuesBuild?: boolean;
    onShowSource?: () => void;
  }

  let { html, continuesBuild = false, onShowSource }: Props = $props();

  const session = getSurfaceContext().workspace;
  const origin = getHtmlBlockOrigin();
  const images = getMarkdownImageContext();
  const page = new HtmlWithLocalImages(
    () => html,
    () => {
      const serverId = images?.serverId();
      return serverId ? { serverId, ctx: images?.ctx() } : null;
    },
  );

  const replyMessage = getReplyFrameMessage();
  const layout = $derived(replyFrameLayoutOf(replyMessage?.(), html));
  const storedSizes = $derived.by(() => {
    if (!layout) return undefined;
    const heights = layout.heights ?? [];
    const report = frameHeightReporter(heights, async (width, height) => {
      const tabId = origin?.().tabId;
      const sessionId = tabId ? session?.sessionFor(tabId)?.id : undefined;
      if (tabId && sessionId) await session!.apiFor(tabId).artifactFrameHeightReport({ sessionId, attachmentId: layout.attachmentId, width, height });
    });
    return { heights, report };
  });

  let saving = $state(false);
  let saved = $state<{ workId: string; title: string } | null>(null);

  async function ensureSaved(): Promise<{ workId: string; title: string } | null> {
    if (saved) return saved;
    if (saving || !session) return null;
    saving = true;
    try {
      saved = await session.createArtifact(page.html ?? html, origin?.().tabId);
      return saved;
    } finally {
      saving = false;
    }
  }

  async function saveAsArtifact() {
    await ensureSaved();
    requestInputFocus();
  }

  async function openInSplit() {
    const work = await ensureSaved();
    if (work) session?.openWork(work.workId);
    requestInputFocus();
  }

  function saveAsHtml() {
    downloadPayload(htmlBlockFileName(html), "text/html", { contents: page.html ?? html, encoding: "utf8" });
    requestInputFocus();
  }
</script>

{#snippet action(
  label: string,
  testId: string,
  onclick: () => void,
  icon: typeof DownloadIcon,
  disabled = false,
)}
  {@const Icon = icon}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props: tooltipProps })}
        <button
          {...tooltipProps}
          type="button"
          class="artifact-action"
          data-testid={testId}
          aria-label={label}
          {disabled}
          {onclick}
        >
          <Icon size={14} />
        </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content value={label} />
  </TooltipUI.Root>
{/snippet}

<div
  class="html-block rounded-xl outline-offset-4 data-[conversation-find=match]:outline-2 data-[conversation-find=match]:outline-[color:var(--solus-diff-find-bg)] data-[conversation-find=active]:outline-2 data-[conversation-find=active]:outline-[color:var(--solus-diff-find-active-bg)] {origin ? 'w-full' : ''}"
  data-testid="html-block"
  {@attach findableVisual(layout?.text)}
  data-conversation-preview={origin ? true : undefined}
>
  {#snippet rail(pill?: Snippet<[Snippet]>, controls?: Snippet<[Snippet]>)}
    {#if saved}
      <ArtifactRail
        workId={saved.workId}
        title={saved.title}
        linkContext={origin?.().linkContext}
        {pill}
        {controls}
      />
    {/if}
  {/snippet}
  {#snippet building()}
    <HtmlBlockBuilding source={html} />
  {/snippet}
  <SandboxFrame html={page.html ?? undefined} heightKey={html} {storedSizes} expandable={false} header={saved ? rail : undefined} loading={continuesBuild ? building : undefined}>
    {#snippet actions()}
      {#if onShowSource}
        {@render action("Show source", "html-block-source", onShowSource, CodeIcon)}
      {/if}
      {@render action("Save as HTML", "html-block-download", saveAsHtml, DownloadIcon)}
      {#if !saved && session}
        {@render action(
          saving ? "Saving…" : "Save as artifact",
          "html-block-save",
          saveAsArtifact,
          SaveArtifactIcon,
          saving,
        )}
      {/if}
      {#if session && !saved}
        {@render action("Open in split", "html-block-open-split", openInSplit, PanelRightIcon, saving)}
      {/if}
    {/snippet}
  </SandboxFrame>
</div>

<style>
  .html-block {
    margin-block: 0.5rem;
  }
</style>
