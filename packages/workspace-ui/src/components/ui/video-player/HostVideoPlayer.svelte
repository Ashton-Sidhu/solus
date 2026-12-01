<script lang="ts">
  import VideoPlayer from "./VideoPlayer.svelte";
  import { HostMediaUrl, type HostMediaRequest } from "../../../lib/host-media-url.svelte";
  import { downloadHostVideo } from "./video-download";

  interface Props {
    /** The host file or asset to play. Null shows the loading slot. */
    request: HostMediaRequest | null;
    label: string;
    downloadName?: string;
    poster?: string;
    class?: string;
  }

  let { request, label, downloadName, poster, class: className }: Props = $props();
  const media = new HostMediaUrl(() => request);

  async function download() {
    if (request) await downloadHostVideo(request, downloadName);
  }
</script>

<VideoPlayer
  src={media.url}
  {label}
  {poster}
  sourceFailed={media.hasFailed}
  onRetry={() => media.retry()}
  onDownload={request ? download : undefined}
  class={className}
/>
