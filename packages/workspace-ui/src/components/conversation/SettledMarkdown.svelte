<script lang="ts">
  import SvelteMarkdown, { type MarkedExtension, type Renderers, type SanitizeUrlFn, type SvelteMarkdownOptions } from "@humanspeak/svelte-markdown";
  import { untrack } from "svelte";
  import { settledMarkdownBlocks } from "./lib/settled-markdown";

  let { source, options, renderers, extensions, sanitizeUrl }: {
    source: string;
    options: SvelteMarkdownOptions;
    renderers: Partial<Renderers>;
    extensions: MarkedExtension[];
    sanitizeUrl: SanitizeUrlFn;
  } = $props();

  const mountedSource = untrack(() => source);
  const blocks = $derived(source === mountedSource ? settledMarkdownBlocks(source, extensions) : null);
</script>

{#if blocks}
  {#each blocks as block, index (index)}
    {#if "html" in block}
      {@html block.html}
    {:else}
      <SvelteMarkdown source={block.tokens} {options} {renderers} {extensions} {sanitizeUrl} />
    {/if}
  {/each}
{:else}
  <SvelteMarkdown {source} {options} {renderers} {extensions} {sanitizeUrl} />
{/if}
