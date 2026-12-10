<script lang="ts">
  import Media from "../media/Media.svelte";

  let { href = "", title = undefined, text = "" }: { href?: string; title?: string; text?: string } = $props();
</script>

<Media {href} {title} {text} variant="reply" />
