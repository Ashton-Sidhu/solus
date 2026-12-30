<script lang="ts">
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import CodeSpan from "../ui/CodeSpan.svelte";
  import MarkdownAlert from "../ui/MarkdownAlert.svelte";
  import FencedBlock from "./FencedBlock.svelte";
  import TranscriptTable from "./TranscriptTable.svelte";
  import MarkdownLink from "./MarkdownLink.svelte";
  import MarkdownList from "./MarkdownList.svelte";
  import MarkdownBlockquote from "./MarkdownBlockquote.svelte";
  import { sessionUrlExtensions, type AlertType } from "./lib/markdown-extensions";

  let { alertType, text }: { alertType: AlertType; text: string } = $props();

  const markdownRenderers = { table: TranscriptTable, code: FencedBlock, codespan: CodeSpan, link: MarkdownLink, list: MarkdownList, blockquote: MarkdownBlockquote };
</script>

<MarkdownAlert {alertType}>
  {#snippet content()}
    <SvelteMarkdown source={text} renderers={markdownRenderers} extensions={sessionUrlExtensions(text)} sanitizeUrl={markdownSanitizeUrl} />
  {/snippet}
</MarkdownAlert>
