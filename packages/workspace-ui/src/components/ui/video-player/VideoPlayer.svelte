<script lang="ts">
  import {
    Download as DownloadIcon,
    ExternalLink as ExternalLinkIcon,
    Maximize as MaximizeIcon,
    Minimize as MinimizeIcon,
    Pause as PauseIcon,
    PictureInPicture2 as PictureInPictureIcon,
    Play as PlayIcon,
    Repeat as RepeatIcon,
    RotateCcw as ReplayIcon,
    RotateCw as RotateCwIcon,
    TriangleAlert as TriangleAlertIcon,
    Volume2 as VolumeIcon,
    VolumeX as VolumeMutedIcon,
  } from "@lucide/svelte";
  import { Button } from "../button";
  import { cn } from "../../../lib/tw";
  import { requestInputFocus } from "../../../lib/inputFocus";
  import VideoControlButton from "./VideoControlButton.svelte";
  import VideoScrubber from "./VideoScrubber.svelte";
  import {
    VIDEO_CONTROLS_IDLE_MS,
    VIDEO_LOAD_SETTLE_MS,
    VIDEO_PRELOAD_ROOT_MARGIN,
    cyclePlaybackRate,
    formatPlaybackRate,
    formatVideoDuration,
    nextPlaybackRate,
    shouldPauseWhenHidden,
    videoControlsVisible,
    videoErrorOutcome,
    videoFirstFrameTime,
    videoKeyCommand,
    videoPlaybackSource,
    videoPreload,
    videoResumeTime,
    type VideoKeyCommand,
  } from "./video-player";
  import {
    canUsePictureInPicture,
    downloadVideo,
    seekVideoTo,
    stepVideoFrame,
    togglePlay,
    toggleVideoFullscreen,
    toggleVideoPictureInPicture,
  } from "./video-commands";

  interface Props {
    /** The URL to play. Null while it resolves. A new value for the same video
     *  (a renewed signed URL) keeps the playhead; key the player on the video's
     *  identity when it can show a different video. */
    src: string | null;
    /** Names the video for assistive technology. */
    label: string;
    poster?: string;
    /** Width over height of the slot. Every state keeps it, so nothing below
     *  moves when the video loads. Pass the video's own shape when it is known. */
    aspectRatio?: number;
    /** The source could not be resolved at all, so there is nothing to load. */
    sourceFailed?: boolean;
    /** Get a fresh source after a failure. Rejects when there still is none. */
    onRetry?: () => Promise<void>;
    class?: string;
  }

  let {
    src,
    label,
    poster,
    aspectRatio = 16 / 9,
    sourceFailed = false,
    onRetry,
    class: className,
  }: Props = $props();

  let playerEl = $state<HTMLSpanElement | null>(null);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let hasSettledInView = $state(false);
  let playingSrc = $state<string | null>(null);
  let failedSrc = $state<string | null>(null);
  let isRetrying = $state(false);
  let loadAttempt = $state(0);
  // Where the user left the playhead. Not reactive: only the next load reads it.
  let savedTime = 0;

  // Element state, read back through bindings and events. The playhead itself
  // is not here: the scrubber paints it without a reactive update per frame.
  let paused = $state(true);
  let muted = $state(false);
  let playbackRate = $state(1);
  let duration = $state(0);
  let buffered = $state<{ start: number; end: number }[]>([]);
  let currentSecond = $state(0);
  let isLooping = $state(false);
  let hasStarted = $state(false);
  let hasEnded = $state(false);
  let isFullscreen = $state(false);
  let isPictureInPicture = $state(false);

  let isPointerActive = $state(false);
  let isPointerOnControls = $state(false);
  let isScrubbing = $state(false);
  let hasKeyboardFocus = $state(false);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let flash = $state<string | null>(null);
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  const currentSrc = $derived(videoPlaybackSource(src, playingSrc));
  const hasFailed = $derived(
    currentSrc === null ? sourceFailed : failedSrc === currentSrc,
  );
  const controlsShown = $derived(
    videoControlsVisible({
      hasStarted,
      paused,
      isPointerActive,
      isPointerOnControls,
      isScrubbing,
      hasKeyboardFocus,
    }),
  );
  const canPictureInPicture = $derived(videoEl ? canUsePictureInPicture(videoEl) : false);
  const durationLabel = $derived(formatVideoDuration(duration));
  const timeLabel = $derived(
    `${formatVideoDuration(currentSecond) ?? "0:00"} / ${durationLabel ?? "0:00"}`,
  );

  // A player loads once it is near the viewport and the scroll has stopped.
  // The transcript is virtual, so a player mounts again each time its turn
  // scrolls into view; a load would start a media pipeline in the middle of
  // the scroll, every time. Loaded once is enough: a loaded player stops
  // watching.
  $effect(() => {
    const el = videoEl;
    if (!el || hasSettledInView) return;
    let isInView = false;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(settleTimer);
      if (isInView) settleTimer = setTimeout(() => (hasSettledInView = true), VIDEO_LOAD_SETTLE_MS);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        isInView = entries.some((entry) => entry.isIntersecting);
        settle();
      },
      { rootMargin: VIDEO_PRELOAD_ROOT_MARGIN },
    );
    observer.observe(el);
    // Scroll events do not bubble; a capture listener sees every scroller.
    document.addEventListener("scroll", settle, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      clearTimeout(settleTimer);
      document.removeEventListener("scroll", settle, { capture: true });
    };
  });

  function isShownElsewhere(el: HTMLVideoElement): boolean {
    return !!document.fullscreenElement?.contains(el) || document.pictureInPictureElement === el;
  }

  $effect(() => {
    const el = videoEl;
    if (!el) return;
    const pauseWhenHidden = () => {
      if (shouldPauseWhenHidden(document.hidden, isShownElsewhere(el))) el.pause();
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => {
      document.removeEventListener("visibilitychange", pauseWhenHidden);
      el.pause();
    };
  });

  // Solus tabs stay mounted with display:none. That does not send a document
  // visibility event. Observe only playing videos to pause hidden tabs without
  // keeping an observer for every video in the transcript.
  $effect(() => {
    const el = videoEl;
    if (!el || !playingSrc) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => !entry.isIntersecting) && !isShownElsewhere(el)) {
        el.pause();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  });

  $effect(() => {
    const el = videoEl;
    if (!el) return;
    const syncPictureInPicture = () => (isPictureInPicture = document.pictureInPictureElement === el);
    el.addEventListener("enterpictureinpicture", syncPictureInPicture);
    el.addEventListener("leavepictureinpicture", syncPictureInPicture);
    return () => {
      el.removeEventListener("enterpictureinpicture", syncPictureInPicture);
      el.removeEventListener("leavepictureinpicture", syncPictureInPicture);
    };
  });

  $effect(() => {
    const player = playerEl;
    if (!player) return;
    const syncFullscreen = () => (isFullscreen = document.fullscreenElement === player);
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  });

  $effect(() => () => {
    clearTimeout(idleTimer);
    clearTimeout(flashTimer);
  });

  function handleLoadedMetadata() {
    const el = videoEl;
    if (!el) return;
    const resumeAt = videoResumeTime(savedTime, el.duration);
    const seekTo =
      resumeAt ??
      videoFirstFrameTime({
        autoplay: el.autoplay,
        paused: el.paused,
        seeking: el.seeking,
        currentTime: el.currentTime,
        duration: el.duration,
        playedLength: el.played.length,
      });
    if (seekTo === null) return;
    try {
      el.currentTime = seekTo;
    } catch {
      // A refused seek must leave the Play control usable.
    }
  }

  function rememberPlayhead() {
    if (!videoEl) return;
    savedTime = videoEl.currentTime;
    syncCurrentSecond();
  }

  /** The time label changes once a second, not on every frame. */
  function syncCurrentSecond() {
    if (videoEl) currentSecond = Math.floor(videoEl.currentTime);
  }

  function handlePlay() {
    playingSrc = currentSrc;
    hasStarted = true;
    hasEnded = false;
  }

  function handlePause() {
    rememberPlayhead();
    playingSrc = null;
  }

  /** A finished video starts over next time, not at its last frame. */
  function handleEnded() {
    savedTime = 0;
    playingSrc = null;
    hasEnded = true;
  }

  function handleError() {
    rememberPlayhead();
    if (videoErrorOutcome(playingSrc, src) === "use-latest") playingSrc = null;
    else failedSrc = currentSrc;
  }

  async function retry() {
    if (isRetrying) return;
    isRetrying = true;
    try {
      await onRetry?.();
      playingSrc = null;
      failedSrc = null;
      loadAttempt += 1;
    } catch {
      // Still no source: the error state stays, with its Retry.
    } finally {
      isRetrying = false;
    }
  }

  function wakeControls() {
    isPointerActive = true;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => (isPointerActive = false), VIDEO_CONTROLS_IDLE_MS);
  }

  function sleepControls() {
    clearTimeout(idleTimer);
    isPointerActive = false;
  }

  function showFlash(text: string) {
    flash = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (flash = null), 700);
  }

  function setRate(rate: number) {
    playbackRate = rate;
    showFlash(formatPlaybackRate(rate));
  }

  function toggleLoop() {
    isLooping = !isLooping;
    showFlash(isLooping ? "Loop on" : "Loop off");
  }

  async function toggleFullscreen() {
    if (!playerEl) return;
    try {
      await toggleVideoFullscreen(playerEl);
    } catch {
      showFlash("Full screen is not available");
    }
  }

  async function togglePictureInPicture() {
    if (!videoEl || !canPictureInPicture) return;
    try {
      await toggleVideoPictureInPicture(videoEl);
    } catch {
      showFlash("Picture in picture is not available");
    }
  }

  async function download() {
    if (!currentSrc) return;
    try {
      await downloadVideo(currentSrc);
    } catch {
      showFlash("Download failed");
    }
  }

  function runCommand(video: HTMLVideoElement, command: VideoKeyCommand) {
    switch (command.kind) {
      case "toggle-play": return togglePlay(video);
      case "seek-by":
        seekVideoTo(video, video.currentTime + command.seconds);
        return showFlash(`${command.seconds > 0 ? "+" : "−"}${Math.abs(command.seconds)}s`);
      case "step-frame": return stepVideoFrame(video, command.direction);
      case "seek-to-fraction": return seekVideoTo(video, command.fraction * video.duration);
      case "change-rate": return setRate(nextPlaybackRate(playbackRate, command.direction));
      case "toggle-mute":
        muted = !muted;
        return showFlash(muted ? "Muted" : "Sound on");
      case "toggle-loop": return toggleLoop();
      case "toggle-fullscreen": return void toggleFullscreen();
      case "toggle-picture-in-picture": return void togglePictureInPicture();
      case "release-focus":
        playerEl?.blur();
        return requestInputFocus();
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    const video = videoEl;
    if (!video) return;
    // A focused button takes Space and Enter as its own press.
    if ((event.key === " " || event.key === "Enter") && event.target instanceof HTMLButtonElement) return;
    // The browser leaves full screen on Escape by itself.
    if (event.key === "Escape" && isFullscreen) return;
    const command = videoKeyCommand(event);
    if (!command) return;
    // The player's keys are its own: workspace shortcuts listen on the document.
    event.preventDefault();
    event.stopPropagation();
    if (command.kind !== "release-focus") wakeControls();
    runCommand(video, command);
  }

  function handleFocusIn(event: FocusEvent) {
    hasKeyboardFocus = event.target instanceof Element && event.target.matches(":focus-visible");
  }

  function handleFocusOut(event: FocusEvent) {
    if (!(event.relatedTarget instanceof Node && playerEl?.contains(event.relatedTarget))) {
      hasKeyboardFocus = false;
    }
  }
</script>

<!-- A span, so the player is valid where Markdown puts an image: inside a
     paragraph. Every state keeps the same slot, so nothing below moves when the
     video loads, fails, or is retried. -->
<span class={cn("relative block w-full", className)}>
  {#if hasFailed}
    <span
      role="alert"
      class="flex w-full flex-col items-center justify-center gap-3 rounded-lg border border-(--solus-surface-secondary) bg-(--solus-surface-primary) p-4 text-center text-sm text-(--solus-text-secondary)"
      style:aspect-ratio={aspectRatio}
    >
      <span class="inline-flex max-w-full items-center gap-1.5">
        <TriangleAlertIcon size={14} aria-hidden="true" class="shrink-0" />
        <span class="truncate">Video unavailable{label ? ` · ${label}` : ""}</span>
      </span>
      <span class="flex flex-wrap items-center justify-center gap-2">
        {#if onRetry || src}
          <Button
            size="sm"
            variant="secondary"
            disabled={isRetrying}
            onclick={() => void retry()}
            class="pointer-coarse:tap-area "
          >
            <RotateCwIcon aria-hidden="true" />
            {isRetrying ? "Retrying…" : "Retry"}
          </Button>
        {/if}
        {#if src}
          <Button
            size="sm"
            variant="ghost"
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            download={label || undefined}
            class="pointer-coarse:tap-area "
          >
            <ExternalLinkIcon aria-hidden="true" />
            Open
          </Button>
        {/if}
      </span>
    </span>
  {:else if currentSrc}
    <!-- The player owns its paint and layout: the playhead, the fading bar,
         and the decoded frames repaint inside it and never make the
         transcript around it lay out again. -->
    <!-- The group takes focus so its keys work after a click on the video. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <span
      bind:this={playerEl}
      role="group"
      aria-label={label || "Video"}
      tabindex="0"
      class="@container/video relative block w-full overflow-hidden rounded-lg bg-black outline-none [contain:layout_paint] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--solus-tx-focus-ring) [&:fullscreen]:rounded-none {controlsShown || paused
        ? ''
        : 'cursor-none'}"
      style:aspect-ratio={aspectRatio}
      onkeydown={handleKeydown}
      onpointermove={wakeControls}
      onpointerdown={wakeControls}
      onpointerleave={sleepControls}
      onfocusin={handleFocusIn}
      onfocusout={handleFocusOut}
    >
      {#key loadAttempt}
        <!-- svelte-ignore a11y_media_has_caption -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <video
          bind:this={videoEl}
          bind:paused
          bind:muted
          bind:playbackRate
          bind:duration
          bind:buffered
          src={currentSrc}
          {poster}
          loop={isLooping}
          playsinline
          preload={videoPreload(hasSettledInView)}
          class="block size-full object-contain"
          onclick={() => videoEl && togglePlay(videoEl)}
          ondblclick={() => void toggleFullscreen()}
          onloadedmetadata={handleLoadedMetadata}
          ontimeupdate={syncCurrentSecond}
          onplay={handlePlay}
          onpause={handlePause}
          onended={handleEnded}
          onseeked={rememberPlayhead}
          onerror={handleError}
        ></video>
      {/key}

      {#if videoEl && paused && (!hasStarted || hasEnded) && !isScrubbing}
        <button
          type="button"
          tabindex="-1"
          aria-label={hasEnded ? "Play again" : "Play"}
          class="absolute top-1/2 left-1/2 flex size-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white shadow-lg ring-1 ring-white/15 transition-[scale,background-color] duration-150 ease-(--ease-premium) hover:scale-105 hover:bg-black/70 motion-reduce:transition-none"
          onclick={() => videoEl && togglePlay(videoEl)}
        >
          {#if hasEnded}
            <ReplayIcon size={20} aria-hidden="true" />
          {:else}
            <PlayIcon size={20} aria-hidden="true" class="ml-0.5 fill-current" />
          {/if}
        </button>
        {#if !hasStarted && durationLabel && !controlsShown}
          <span class="pointer-events-none absolute right-2 bottom-2 rounded-md bg-black/65 px-1.5 py-0.5 text-xs text-white tabular-nums">
            {durationLabel}
          </span>
        {/if}
      {/if}

      {#if flash}
        <span
          role="status"
          class="pointer-events-none absolute top-2 right-2 rounded-md bg-black/65 px-2 py-1 text-xs font-medium text-white tabular-nums"
        >
          {flash}
        </span>
      {/if}

      <!-- The floating bar. It fades with opacity only and stays mounted, so
           showing it costs no layout. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <span
        class="absolute inset-x-2 bottom-2 flex h-9 items-center gap-0.5 rounded-xl bg-black/65 px-1 text-white shadow-lg ring-1 ring-white/10 transition-[opacity,translate] duration-200 ease-(--ease-premium) motion-reduce:transition-none pointer-coarse:h-11 {controlsShown
          ? 'opacity-100'
          : 'pointer-events-none translate-y-1 opacity-0'}"
        inert={!controlsShown}
        onpointerenter={() => (isPointerOnControls = true)}
        onpointerleave={() => (isPointerOnControls = false)}
      >
        <VideoControlButton
          label={paused ? "Play (k)" : "Pause (k)"}
          icon={paused ? PlayIcon : PauseIcon}
          iconClass="fill-current"
          onclick={() => videoEl && togglePlay(videoEl)}
        />
        <span class="shrink-0 px-1.5 text-xs whitespace-nowrap text-white/90 tabular-nums @max-[16rem]/video:hidden">
          {timeLabel}
        </span>
        {#if videoEl}
          <VideoScrubber
            video={videoEl}
            {duration}
            isPlaying={!paused}
            {buffered}
            {currentSecond}
            onScrubChange={(value) => (isScrubbing = value)}
          />
        {/if}
        <Button
          variant="ghost"
          size="sm"
          aria-label="Playback speed"
          title="Playback speed (< and >)"
          class="h-7 shrink-0 px-1.5 text-xs text-white tabular-nums hover:bg-white/15 hover:text-white dark:hover:bg-white/15 pointer-coarse:tap-area @max-[22rem]/video:hidden"
          onclick={() => setRate(cyclePlaybackRate(playbackRate))}
        >
          {formatPlaybackRate(playbackRate)}
        </Button>
        <VideoControlButton
          label={isLooping ? "Loop on (r)" : "Loop off (r)"}
          icon={RepeatIcon}
          pressed={isLooping}
          class="@max-[28rem]/video:hidden"
          onclick={toggleLoop}
        />
        <VideoControlButton
          label={muted ? "Unmute (m)" : "Mute (m)"}
          icon={muted ? VolumeMutedIcon : VolumeIcon}
          class="@max-[20rem]/video:hidden"
          onclick={() => (muted = !muted)}
        />
        {#if canPictureInPicture}
          <VideoControlButton
            label={isPictureInPicture ? "Exit picture in picture (p)" : "Picture in picture (p)"}
            icon={PictureInPictureIcon}
            pressed={isPictureInPicture}
            class="@max-[30rem]/video:hidden"
            onclick={() => void togglePictureInPicture()}
          />
        {/if}
        <VideoControlButton
          label="Download"
          icon={DownloadIcon}
          class="@max-[26rem]/video:hidden"
          onclick={() => void download()}
        />
        <VideoControlButton
          label={isFullscreen ? "Exit full screen (f)" : "Full screen (f)"}
          icon={isFullscreen ? MinimizeIcon : MaximizeIcon}
          onclick={() => void toggleFullscreen()}
        />
      </span>
    </span>
  {:else}
    <span
      role="status"
      aria-label="Loading video"
      class="block w-full rounded-lg bg-(--solus-surface-primary)"
      style:aspect-ratio={aspectRatio}
    ></span>
  {/if}
</span>
