<script lang="ts">
  import { decodeHtmlEntities } from "../conversation/lib/html-entities";

  interface Props {
    raw?: string;
    text?: string;
  }

  let { raw = "", text }: Props = $props();

  const copyText = $derived(decodeHtmlEntities(text ?? raw.replace(/^`+|`+$/g, "")));
</script>

<code>{copyText}</code>
