<script lang="ts">
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import { assistantMarkdownOptions } from "./lib/assistant-markdown";
  import { sessionUrlExtensions } from "./lib/markdown-extensions";
  import { settledMarkdownBlocks, splitSettledThought } from "./lib/settled-markdown";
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
    {@const parts = splitSettledThought(thought)}
    {@const extensions = sessionUrlExtensions(thought)}
    {@const settledBlocks = parts.settled ? settledMarkdownBlocks(parts.settled, extensions) : null}
    <div class="prose prose-thought response-markdown min-w-0" class:is-step={step}>
      {#if settledBlocks}
        {#each settledBlocks as block, blockIndex (blockIndex)}
          {#if "html" in block}
            {@html block.html}
          {:else}
            <SvelteMarkdown
              source={block.tokens}
              options={thoughtMarkdownOptions}
              renderers={markdownRenderers}
              {extensions}
              sanitizeUrl={markdownSanitizeUrl}
            />
          {/if}
        {/each}
      {:else if parts.settled}
        <SvelteMarkdown
          source={parts.settled}
          options={thoughtMarkdownOptions}
          renderers={markdownRenderers}
          {extensions}
          sanitizeUrl={markdownSanitizeUrl}
        />
      {/if}
      {#if parts.tail}
        <SvelteMarkdown
          source={parts.tail}
          options={thoughtMarkdownOptions}
          renderers={markdownRenderers}
          {extensions}
          sanitizeUrl={markdownSanitizeUrl}
        />
      {/if}
    </div>
  {/each}
</div>
