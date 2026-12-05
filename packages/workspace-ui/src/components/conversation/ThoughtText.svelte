<script lang="ts">
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import { assistantMarkdownOptions } from "./lib/assistant-markdown";
  import FencedBlock from "./FencedBlock.svelte";
  import MarkdownLink from "./MarkdownLink.svelte";
  import MarkdownList from "./MarkdownList.svelte";
  import MarkdownBlockquote from "./MarkdownBlockquote.svelte";
  import CodeSpan from "../ui/CodeSpan.svelte";

  let { thoughts, step = false }: { thoughts: string[]; step?: boolean } = $props();

  const markdownRenderers = { code: FencedBlock, codespan: CodeSpan, link: MarkdownLink, list: MarkdownList, blockquote: MarkdownBlockquote };
  const thoughtMarkdownOptions = { ...assistantMarkdownOptions, breaks: true };
</script>

<div
  class="flex max-h-96 flex-col gap-3 overflow-y-auto overscroll-contain py-1 select-text"
  data-testid="thought-text"
>
  {#each thoughts as thought, i (i)}
    <div class="prose prose-thought response-markdown min-w-0" class:is-step={step}>
      <SvelteMarkdown
        source={thought}
        options={thoughtMarkdownOptions}
        renderers={markdownRenderers}
        sanitizeUrl={markdownSanitizeUrl}
      />
    </div>
  {/each}
</div>
