<script lang="ts">
  import MarkdownImage from "./MarkdownImage.svelte";

  let { href = "", title = undefined, text = "" }: { href?: string; title?: string; text?: string } = $props();
</script>

<MarkdownImage {href} {title} {text} expandable />
