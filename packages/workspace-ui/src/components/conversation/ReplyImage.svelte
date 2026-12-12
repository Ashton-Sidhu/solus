<script lang="ts">
  import type { ComponentProps } from "svelte";
  import Media from "../media/Media.svelte";

  let { href = "", title = undefined, text = "", attributes }: {
    href?: string;
    title?: string;
    text?: string;
    attributes?: ComponentProps<typeof Media>["attributes"];
  } = $props();
</script>

<span data-reply-image class="block min-w-0">
  <Media {attributes} {href} {title} {text} caption={text} variant="reply" />
</span>
