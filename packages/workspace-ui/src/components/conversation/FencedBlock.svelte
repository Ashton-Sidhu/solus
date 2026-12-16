<script lang="ts">
  import { Code as CodeIcon, Eye as EyeIcon, Play as PlayIcon } from "@lucide/svelte";
  import { INLINE_REVIEW_FENCE, parseInlineReviewGuide } from "@solus/contracts/inline-review-guide";
  import { getTurnDiffReader } from "./lib/inline-review-context";
  import CodeBlock from "../ui/CodeBlock.svelte";
  import SandboxFrame from "../artifact/SandboxFrame.svelte";
  import HtmlBlock from "./HtmlBlock.svelte";
  import HtmlBlockBuilding from "./HtmlBlockBuilding.svelte";
  import ConversationArtifact from "./ConversationArtifact.svelte";
  import { fenceArtifactIdentity } from "./lib/artifact-revisions";
  import { getArtifactRevisions, getArtifactMessage } from "./lib/artifact-revisions-context";
  import MermaidBlock from "./MermaidBlock.svelte";
  import { fenceIsSettled, fenceLanguage, fenceRenderMode, isHtmlFence } from "./lib/html-block";
  import { isMermaidFence, mermaidRenderMode, preloadMermaid } from "./lib/mermaid-block";
  import { isMarkdownFence } from "./lib/markdown-fence";
  import { getReplyIsStreaming } from "./lib/reply-frame-layout";
  import { UNMEASURED_REPLY_HEIGHT } from "@solus/contracts/session-history";

  interface Props {
    text: string;
    lang?: string;
    raw?: string;
  }

  let { text, lang, raw }: Props = $props();

  const getReader = getTurnDiffReader();
  const guide = $derived(lang === INLINE_REVIEW_FENCE && fenceIsSettled(raw) ? parseInlineReviewGuide(text) : null);
  const language = $derived(fenceLanguage(lang));
  const artifactRevisions = getArtifactRevisions();
  const artifactMessage = getArtifactMessage();
  const revisions = $derived(artifactRevisions?.().get(`fence:${fenceArtifactIdentity(lang)}`));
  const revision = $derived(revisions?.find((entry) => entry.messageId === artifactMessage?.() && entry.html === text));
  const replyIsStreaming = getReplyIsStreaming();
  const mode = $derived.by(() => {
    if (!fenceIsSettled(raw)) {
      return isHtmlFence(lang) && replyIsStreaming?.() && fenceRenderMode(lang, text) === "block" ? "pending-block" : "code";
    }
    if (isHtmlFence(lang)) return fenceRenderMode(lang, text);
    if (isMermaidFence(lang) && mermaidRenderMode(lang) === "diagram") return "diagram";
    if (isMarkdownFence(lang)) return "markdown";
    return "code";
  });

  $effect(() => {
    if (mode === "code" && isMermaidFence(lang)) preloadMermaid();
  });

  function buildShown() {
    continuesBuild = true;
  }

  let rendered = $state(false);
  let continuesBuild = $state(false);
  let previewsMarkdown = $state(false);
</script>

{#snippet markdownActions()}
  <button
    type="button"
    class="solus-code-action"
    data-testid="markdown-fence-preview"
    title={previewsMarkdown ? "Show the Markdown source" : "Show the rendered Markdown"}
    onclick={() => (previewsMarkdown = !previewsMarkdown)}
  >
    {#if previewsMarkdown}
      <CodeIcon size={11} />
      Source
    {:else}
      <EyeIcon size={11} />
      Preview
    {/if}
  </button>
{/snippet}

{#snippet markdownPreview()}
  {#await import("./MarkdownFencePreview.svelte") then module}
    <module.default {text} />
  {/await}
{/snippet}

{#if guide}
  <SandboxFrame>
    <div class="not-prose flex h-[min(70vh,52rem)] w-full min-w-0 flex-col overflow-hidden [.artifact-frame.expanded_&]:h-full">
      {#await import("./InlineReviewGuide.svelte") then module}
        <module.default draft={guide} read={getReader?.()} />
      {/await}
    </div>
  </SandboxFrame>
{:else if mode === "block"}
  {#if revisions && revision}
    <ConversationArtifact {revisions} {revision} />
  {:else}
    <HtmlBlock html={text} {continuesBuild} />
  {/if}
{:else if mode === "pending-block"}
  <div
    {@attach buildShown}
    class="not-prose my-2 w-full animate-in fade-in duration-150 motion-reduce:animate-none"
    style:height="{UNMEASURED_REPLY_HEIGHT}px"
  >
    <HtmlBlockBuilding source={text} />
  </div>
{:else if mode === "diagram"}
  <MermaidBlock {text} />
{:else if rendered}
  <HtmlBlock html={text} onShowSource={() => (rendered = false)} />
{:else if mode === "snippet"}
  <CodeBlock {text} lang={language}>
    {#snippet actions()}
      <button
        type="button"
        class="solus-code-action"
        data-testid="html-snippet-render"
        onclick={() => (rendered = true)}
      >
        <PlayIcon size={11} />
        Render
      </button>
    {/snippet}
  </CodeBlock>
{:else}
  <CodeBlock
    {text}
    lang={language}
    actions={mode === "markdown" ? markdownActions : undefined}
    rendered={mode === "markdown" && previewsMarkdown ? markdownPreview : undefined}
  />
{/if}
