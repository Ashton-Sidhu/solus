<script lang="ts">
  import ArrowSquareOutIcon from "@lucide/svelte/icons/external-link";
  import PlayIcon from "@lucide/svelte/icons/play";
  import { localApi } from "@solus/client-core/local-api";
  import { formatVideoDuration, videoFirstFrameTime } from "../ui/video-player/video-player";
  import { mediaProvider } from "../../lib/githubMarkdown";

  interface Props {
    url: string;
    href: string;
    label: string;
    onOpen: () => void;
    onLoadError: () => void;
  }

  let { url, href, label, onOpen, onLoadError }: Props = $props();
  const provider = $derived(mediaProvider(href));
  let duration = $state<string | null>(null);

  function showFirstFrame(event: Event & { currentTarget: HTMLVideoElement }) {
    const el = event.currentTarget;
    duration = formatVideoDuration(el.duration);
    const seekTo = videoFirstFrameTime({
      autoplay: el.autoplay,
      paused: el.paused,
      seeking: el.seeking,
      currentTime: el.currentTime,
      duration: el.duration,
      playedLength: el.played.length,
    });
    if (seekTo !== null) el.currentTime = seekTo;
  }
</script>

<div class="my-3 flex flex-col gap-1.5">
  <button
    type="button"
    class="group relative block aspect-video w-full cursor-pointer overflow-hidden rounded-lg bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    aria-label="Play {label}{duration ? `, ${duration}` : ''}"
    onclick={onOpen}
  >
    {#key url}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        src={url}
        muted
        playsinline
        preload="metadata"
        aria-hidden="true"
        tabindex="-1"
        class="pointer-events-none size-full object-contain"
        onloadedmetadata={showFirstFrame}
        onerror={onLoadError}
      ></video>
    {/key}
    <span class="absolute inset-0 flex items-center justify-center">
      <span class="flex size-12 items-center justify-center rounded-full bg-black/55 text-white transition-colors group-hover:bg-black/70">
        <PlayIcon size={20} fill="currentColor" aria-hidden="true" />
      </span>
    </span>
    {#if duration}
      <span class="absolute right-2 bottom-2 rounded bg-black/65 px-1.5 text-xs leading-5 text-white tabular-nums">
        {duration}
      </span>
    {/if}
  </button>
  {#if provider}
    <a
      {href}
      class="inline-flex w-fit items-center gap-1 text-xs text-(--solus-text-tertiary) transition-colors hover:text-(--solus-text-secondary)"
      onclick={(event) => {
        event.preventDefault();
        void localApi.openExternal(href);
      }}
    >
      Open on {provider}
      <ArrowSquareOutIcon size={11} aria-hidden="true" />
    </a>
  {/if}
</div>
