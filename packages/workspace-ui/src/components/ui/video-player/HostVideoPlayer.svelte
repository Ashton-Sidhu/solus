<script lang="ts">
  import VideoPlayer from "./VideoPlayer.svelte";
  import { HostMediaUrl, type HostMediaRequest } from "../../../lib/host-media-url.svelte";

  interface Props {
    request: HostMediaRequest | null;
    label: string;
    poster?: string;
    aspectRatio?: number;
    class?: string;
  }

  let { request, label, poster, aspectRatio, class: className }: Props = $props();
  const media = new HostMediaUrl(() => request);
</script>

<VideoPlayer
  src={media.url}
  {label}
  {poster}
  {aspectRatio}
  sourceFailed={media.hasFailed}
  onRetry={() => media.retry()}
  class={className}
/>
