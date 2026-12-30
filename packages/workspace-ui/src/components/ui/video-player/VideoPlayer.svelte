<script lang="ts">
  import {
    Copy as CopyIcon,
    Download as DownloadIcon,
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
  import { getOwnerWindow } from "../../../lib/owner-window";
  import { downloadWithFeedback } from "../../../lib/download-feedback";
  import { canCopyPng, copyPng } from "../../../lib/png-clipboard";
  import { saveSignedUrl } from "../../../lib/signed-file-download";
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
    seekVideoTo,
    stepVideoFrame,
    togglePlay,
    toggleVideoFullscreen,
    toggleVideoPictureInPicture,
  } from "./video-commands";
  import { videoCrossOrigin, videoFramePng } from "./video-frame";

  interface Props {
    src: string | null;
    label: string;
    poster?: string;
    aspectRatio?: number;
    sourceFailed?: boolean;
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
  const ownerWindow = getOwnerWindow();
  const ownerDocument = ownerWindow.document;

  let playerEl = $state<HTMLSpanElement | null>(null);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let videoWidth = $state(0);
  let videoHeight = $state(0);
  const displayRatio = $derived(videoWidth && videoHeight ? videoWidth / videoHeight : aspectRatio);
  let hasSettledInView = $state(false);
  let playingSrc = $state<string | null>(null);
  let failedSrc = $state<string | null>(null);
  let isRetrying = $state(false);
  let loadAttempt = $state(0);
  let savedTime = 0;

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
  const crossOrigin = $derived(currentSrc === null ? undefined : videoCrossOrigin(currentSrc));
  const canCopyFrame = $derived(crossOrigin !== undefined && canCopyPng(ownerWindow));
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
    ownerDocument.addEventListener("scroll", settle, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      clearTimeout(settleTimer);
      ownerDocument.removeEventListener("scroll", settle, { capture: true });
    };
  });

  function isShownElsewhere(el: HTMLVideoElement): boolean {
    return !!ownerDocument.fullscreenElement?.contains(el) || ownerDocument.pictureInPictureElement === el;
  }

  $effect(() => {
    const el = videoEl;
    if (!el) return;
    const pauseWhenHidden = () => {
      if (shouldPauseWhenHidden(ownerDocument.hidden, isShownElsewhere(el))) el.pause();
    };
    ownerDocument.addEventListener("visibilitychange", pauseWhenHidden);
    return () => {
      ownerDocument.removeEventListener("visibilitychange", pauseWhenHidden);
      el.pause();
    };
  });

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
    const syncPictureInPicture = () => (isPictureInPicture = ownerDocument.pictureInPictureElement === el);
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
    const syncFullscreen = () => (isFullscreen = ownerDocument.fullscreenElement === player);
    ownerDocument.addEventListener("fullscreenchange", syncFullscreen);
    return () => ownerDocument.removeEventListener("fullscreenchange", syncFullscreen);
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
    }
  }

  function rememberPlayhead() {
    if (!videoEl) return;
    savedTime = videoEl.currentTime;
    syncCurrentSecond();
  }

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

  function showFlash(text: string, durationMs = 700) {
    flash = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (flash = null), durationMs);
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

  async function copyFrame() {
    const video = videoEl;
    if (!video) return;
    if (!canCopyFrame) return showFlash("Copy frame is not available", 2500);
    try {
      await copyPng(() => videoFramePng(video), ownerWindow);
      showFlash("Frame copied", 1500);
    } catch (error) {
      const isRefused = error instanceof Error && error.name === "NotAllowedError";
      showFlash(isRefused || !(error instanceof Error) ? "The clipboard is not available" : error.message, 2500);
    }
  }

  function download() {
    const source = currentSrc;
    if (!source) return;
    if (isFullscreen) showFlash("Downloading…");
    void downloadWithFeedback(label, () => saveSignedUrl(source, label));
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
      case "copy-frame": return void copyFrame();
      case "release-focus":
        playerEl?.blur();
        return requestInputFocus();
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    const video = videoEl;
    if (!video) return;
    if ((event.key === " " || event.key === "Enter") && event.target instanceof HTMLButtonElement) return;
    if (event.key === "Escape" && isFullscreen) return;
    const command = videoKeyCommand(event);
    if (!command) return;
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

<span class={cn("relative block w-full", className)} style:--video-ratio={displayRatio}>
  {#if hasFailed}
    <span
      role="alert"
      class="flex w-full flex-col items-center justify-center gap-3 rounded-lg border border-(--solus-surface-secondary) bg-(--solus-surface-primary) p-4 text-center text-sm text-(--solus-text-secondary)"
      style:aspect-ratio={displayRatio}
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
            onclick={download}
            class="pointer-coarse:tap-area "
          >
            <DownloadIcon aria-hidden="true" />
            Download
          </Button>
        {/if}
      </span>
    </span>
  {:else if currentSrc}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <span
      bind:this={playerEl}
      role="group"
      aria-label={label || "Video"}
      tabindex="0"
      class="@container/video relative block w-full overflow-hidden rounded-lg bg-black outline-none [contain:layout_paint] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--solus-tx-focus-ring) [&:fullscreen]:rounded-none {controlsShown || paused
        ? ''
        : 'cursor-none'}"
      style:aspect-ratio={displayRatio}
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
          bind:videoWidth
          bind:videoHeight
          bind:buffered
          crossorigin={crossOrigin}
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
        {#if canCopyFrame}
          <VideoControlButton
            label="Copy frame (c)"
            icon={CopyIcon}
            class="@max-[28rem]/video:hidden"
            onclick={() => void copyFrame()}
          />
        {/if}
        <VideoControlButton
          label="Download"
          icon={DownloadIcon}
          class="@max-[26rem]/video:hidden"
          onclick={download}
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
      style:aspect-ratio={displayRatio}
    ></span>
  {/if}
</span>
