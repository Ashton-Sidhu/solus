<script lang="ts">
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import SettledMarkdown from "./SettledMarkdown.svelte";
  import { assistantMarkdownExtensions, assistantMarkdownOptions } from "./lib/assistant-markdown";
  import { markdownFencePreviewSource } from "./lib/markdown-fence-preview";
  import { replyMarkdownRenderers } from "./lib/reply-markdown-renderers";

  /** A settled Markdown fence as the reply's renderer reads it. It loads on
   *  the first preview, so a reply that never shows one never loads it. */
  let { text }: { text: string } = $props();

  const source = $derived(markdownFencePreviewSource(text));
</script>

<SettledMarkdown
  {source}
  options={assistantMarkdownOptions}
  renderers={replyMarkdownRenderers}
  extensions={assistantMarkdownExtensions(source)}
  sanitizeUrl={markdownSanitizeUrl}
/>
