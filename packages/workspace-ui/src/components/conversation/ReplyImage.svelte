<script lang="ts">
  import Media from "../media/Media.svelte";

  let { href = "", title = undefined, text = "" }: { href?: string; title?: string; text?: string } = $props();
</script>

<span data-reply-image class="block min-w-0">
  <Media {href} {title} {text} caption={text} variant="reply" />
</span>
