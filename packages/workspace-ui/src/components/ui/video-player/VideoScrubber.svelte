<script lang="ts">
  import {
    bufferedFraction,
    clampVideoTime,
    formatVideoDuration,
    scrubFraction,
  } from "./video-player";

  /**
   * The scrub track of the floating controls.
   *
   * The transform hint is set only during playback: a long transcript can hold
   * many idle players, and each hint would keep a layer for nothing.
   *
   * The playhead moves with `transform` only, written straight to the DOM on
   * one animation frame loop that runs while the video plays. Nothing reactive
   * changes per frame, so a playing video never invalidates the transcript
   * around it or makes it lay out again.
   */
  interface Props {
    video: HTMLVideoElement;
    duration: number;
    isPlaying: boolean;
    buffered: readonly { end: number }[];
    /** Whole seconds, for assistive technology. */
    currentSecond: number;
    onScrubChange: (isScrubbing: boolean) => void;
  }

  let { video, duration, isPlaying, buffered, currentSecond, onScrubChange }: Props = $props();

  let trackEl = $state<HTMLSpanElement | null>(null);
  let playedEl = $state<HTMLSpanElement | null>(null);
  let thumbEl = $state<HTMLSpanElement | null>(null);
  let hoverFraction = $state<number | null>(null);
  let isScrubbing = $state(false);
  let resumeAfterScrub = false;

  const bufferedShare = $derived(bufferedFraction(buffered, duration));
  const durationLabel = $derived(formatVideoDuration(duration) ?? "0:00");
  const hoverLabel = $derived(
    hoverFraction === null ? null : formatVideoDuration(hoverFraction * duration),
  );

  function paint(fraction = duration > 0 ? video.currentTime / duration : 0) {
    const share = Math.min(1, Math.max(0, fraction));
    if (playedEl) playedEl.style.transform = `scaleX(${share})`;
    if (thumbEl) thumbEl.style.transform = `translateX(${share * 100}%)`;
  }

  // A paused video moves only when it seeks; a playing one is painted once a
  // frame and only while it plays.
  $effect(() => {
    const el = video;
    const repaint = () => paint();
    el.addEventListener("seeked", repaint);
    el.addEventListener("timeupdate", repaint);
    el.addEventListener("durationchange", repaint);
    repaint();
    return () => {
      el.removeEventListener("seeked", repaint);
      el.removeEventListener("timeupdate", repaint);
      el.removeEventListener("durationchange", repaint);
    };
  });

  $effect(() => {
    if (!isPlaying || isScrubbing) return;
    let frame = requestAnimationFrame(function tick() {
      paint();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  });

  function fractionAt(clientX: number): number {
    const rect = trackEl?.getBoundingClientRect();
    return rect ? scrubFraction(clientX, rect) : 0;
  }

  function seekToFraction(fraction: number) {
    paint(fraction);
    video.currentTime = clampVideoTime(fraction * duration, duration);
  }

  function handlePointerDown(event: PointerEvent) {
    if (event.button !== 0 || !(duration > 0)) return;
    event.preventDefault();
    trackEl?.setPointerCapture(event.pointerId);
    resumeAfterScrub = !video.paused;
    video.pause();
    isScrubbing = true;
    onScrubChange(true);
    seekToFraction(fractionAt(event.clientX));
  }

  function handlePointerMove(event: PointerEvent) {
    const fraction = fractionAt(event.clientX);
    hoverFraction = fraction;
    if (isScrubbing) seekToFraction(fraction);
  }

  function endScrub() {
    if (!isScrubbing) return;
    isScrubbing = false;
    onScrubChange(false);
    if (resumeAfterScrub) void video.play().catch(() => {});
  }
</script>

<!-- The 24px hit area keeps the 4px track easy to grab. Arrow keys reach
     the player's own key handler, which seeks. -->
<span
  bind:this={trackEl}
  role="slider"
  tabindex="0"
  aria-label="Seek"
  aria-valuemin={0}
  aria-valuemax={Math.round(duration) || 0}
  aria-valuenow={currentSecond}
  aria-valuetext={`${formatVideoDuration(currentSecond) ?? "0:00"} of ${durationLabel}`}
  class="group/scrub relative flex h-6 min-w-10 flex-1 cursor-pointer touch-none items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-white/70 pointer-coarse:h-8"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={endScrub}
  onpointercancel={endScrub}
  onpointerleave={() => (hoverFraction = null)}
>
  <span class="relative block h-1 w-full overflow-hidden rounded-full bg-white/25 transition-[height] duration-100 group-hover/scrub:h-1.5">
    <span
      class="absolute inset-0 origin-left rounded-full bg-white/35"
      style:transform={`scaleX(${bufferedShare})`}
    ></span>
    <span
      bind:this={playedEl}
      class="absolute inset-0 origin-left rounded-full bg-white {isPlaying ? 'will-change-transform' : ''}"
    ></span>
  </span>
  <!-- The thumb rides a full-width layer, so a percent translate is a share
       of the track. -->
  <span
    bind:this={thumbEl}
    class="pointer-events-none absolute inset-y-0 left-0 w-full {isPlaying ? 'will-change-transform' : ''}"
  >
    <span
      class="absolute top-1/2 left-0 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-white shadow-sm transition-transform duration-100 group-hover/scrub:scale-100 group-focus-visible/scrub:scale-100 {isScrubbing
        ? 'scale-100'
        : ''}"
    ></span>
  </span>
  {#if hoverLabel !== null && hoverFraction !== null}
    <span
      class="pointer-events-none absolute bottom-full mb-2 -translate-x-1/2 rounded-md bg-black/80 px-1.5 py-0.5 text-xs text-white tabular-nums"
      style:left={`clamp(1.25rem, ${hoverFraction * 100}%, calc(100% - 1.25rem))`}
    >
      {hoverLabel}
    </span>
  {/if}
</span>
