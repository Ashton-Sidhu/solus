<script lang="ts">
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import MarkdownLink from "../conversation/MarkdownLink.svelte";
  import MarkdownListItem from "../ui/MarkdownListItem.svelte";

  let { markdown }: { markdown: string } = $props();

  const renderers = { link: MarkdownLink, listitem: MarkdownListItem };
</script>

<div class="automation-prose select-text">
  <SvelteMarkdown source={markdown} {renderers} sanitizeUrl={markdownSanitizeUrl} />
</div>

<style>
  .automation-prose {
    display: flex;
    flex-direction: column;
    gap: 1.625rem;
    font-size: var(--text-sm);
    font-weight: 400;
    line-height: 1.75;
    color: color-mix(in oklab, var(--foreground) 78%, var(--muted-foreground));
    text-wrap: pretty;
  }

  .automation-prose :global(p) {
    margin: 0;
  }

  .automation-prose :global(ol),
  .automation-prose :global(ul) {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .automation-prose :global(ol) {
    counter-reset: step;
    gap: 1.625rem;
  }


  .automation-prose :global(ol > li) {
    counter-increment: step;
    position: relative;
    padding-left: 2.625rem;
    min-width: 0;
  }
  .automation-prose :global(ol > li)::before {
    content: counter(step, decimal-leading-zero);
    position: absolute;
    top: 0.375rem;
    left: 0;
    font-size: var(--text-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: color-mix(in oklab, var(--muted-foreground) 75%, transparent);
  }

  .automation-prose :global(li > ul),
  .automation-prose :global(li > ol),
  .automation-prose :global(li > p + p) {
    margin-top: 0.75rem;
  }

  .automation-prose :global(ul) {
    gap: 0.5625rem;
    padding-left: 0.125rem;
  }
  .automation-prose :global(ul > li) {
    position: relative;
    padding-left: 0.9375rem;
    min-width: 0;
  }
  .automation-prose :global(ul > li)::before {
    content: "";
    position: absolute;
    top: 0.725rem;
    left: 0;
    width: 0.1875rem;
    height: 0.1875rem;
    border-radius: 9999px;
    background: color-mix(in oklab, var(--muted-foreground) 55%, transparent);
  }
  .automation-prose :global(li ul) {
    font-size: var(--text-sm);
    line-height: 1.65;
  }
  .automation-prose :global(li ul > li)::before {
    top: 0.6rem;
  }

  .automation-prose :global(code) {
    font-family: var(--solus-code-font-family);
    font-size: var(--text-sm);
    font-weight: 400;
    background: none;
    color: color-mix(in oklab, var(--primary) 78%, var(--foreground));
  }
  .automation-prose :global(pre) {
    margin: 0;
    padding: 0.625rem 0.75rem;
    overflow-x: auto;
    font-size: var(--text-sm);
    line-height: 1.6;
    border: 0.0625rem solid color-mix(in oklab, var(--border) 55%, transparent);
    border-radius: 0.5rem;
  }
  .automation-prose :global(pre code) {
    font-size: 1em;
    color: inherit;
  }

  .automation-prose :global(strong) {
    font-weight: inherit;
    color: var(--foreground);
  }

  .automation-prose :global(a) {
    color: inherit;
    overflow-wrap: anywhere;
    text-decoration: underline;
    text-decoration-thickness: 0.0625rem;
    text-decoration-color: color-mix(in oklch, var(--foreground) 28%, transparent);
    text-underline-offset: 0.1875rem;
    transition: text-decoration-color 120ms ease;
  }
  .automation-prose :global(a:hover) {
    text-decoration-color: var(--primary);
  }
  .automation-prose :global(h1),
  .automation-prose :global(h2),
  .automation-prose :global(h3),
  .automation-prose :global(h4) {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: 500;
    line-height: 1.5;
    color: var(--foreground);
  }

  .automation-prose :global(blockquote) {
    margin: 0;
    padding-left: 0.8em;
    border-left: 0.1875rem solid color-mix(in oklab, var(--border) 70%, transparent);
  }
</style>
