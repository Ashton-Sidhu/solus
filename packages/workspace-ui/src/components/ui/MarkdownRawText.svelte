<script lang="ts">
  import { decodeHtmlEntities } from "../../lib/githubMarkdown";

  interface Props {
    text?: string;
  }
  const { text = "" }: Props = $props();
</script>

{decodeHtmlEntities(text)}
