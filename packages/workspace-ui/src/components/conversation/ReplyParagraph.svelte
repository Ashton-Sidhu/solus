<script lang="ts">
  import type { Snippet } from "svelte";
  import { isImageSet } from "./lib/image-set";

  let { raw = "", children }: { raw?: string; children?: Snippet } = $props();

  const showsImageSet = $derived(isImageSet(raw));
</script>

<p
  class={showsImageSet
    ? "flex flex-wrap items-start gap-3 [&>br]:hidden [&>[data-reply-image]]:max-w-full @min-[48rem]/pane:[&>[data-reply-image]]:max-w-[calc(50%-0.375rem)] [&>[data-reply-image]:has(video)]:w-full"
    : "[&>[data-reply-image]:not(:first-child)]:mt-[0.65em]"}
>{@render children?.()}</p>
