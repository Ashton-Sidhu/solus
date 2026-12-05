<script lang="ts">
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import SettledMarkdown from "./SettledMarkdown.svelte";
  import { assistantMarkdownExtensions, assistantMarkdownOptions } from "./lib/assistant-markdown";
  import { markdownFencePreviewSource } from "./lib/markdown-fence-preview";
  import { replyMarkdownRenderers } from "./lib/reply-markdown-renderers";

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
