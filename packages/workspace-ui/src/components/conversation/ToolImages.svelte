<script lang="ts">
  import Media from "../media/Media.svelte";
  import { setMediaGallery, type MediaGalleryImage } from "../media/lib/media-gallery";

  let { images }: { images: (MediaGalleryImage & { hostPath?: string })[] } = $props();
  setMediaGallery(() => images);
</script>

<div
  class={[
    "flex flex-wrap items-start gap-2 [&>img]:rounded-lg [&>img]:border [&>img]:border-border/50 [&>img]:object-contain",
    images.length === 1
      ? "[&>img]:max-h-80 [&>img]:max-w-[min(100%,360px)]"
      : "[&>img]:max-h-28 [&>img]:max-w-[min(100%,12rem)]",
  ]}
>
  {#each images as image (image.href)}
    <Media href={image.href} hostPath={image.hostPath} text={image.name} opensViewer />
  {/each}
</div>
