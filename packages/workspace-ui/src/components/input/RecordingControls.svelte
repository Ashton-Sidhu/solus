<script lang="ts">
  import { on } from "svelte/events";
  import { getOwnerWindow } from "../../lib/owner-window";
  import {
    Check as CheckIcon,
    AudioLines,
    Mic as MicrophoneIcon,
    LoaderCircle as SpinnerGapIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import WaveformVisualizer from './WaveformVisualizer.svelte'
  import VoiceTranscriptPreview from './VoiceTranscriptPreview.svelte'
  import type { VoicePartial } from '@solus/contracts/voice-stream'
  import type { VoiceState } from '../../lib/voice-recorder.svelte'
  import { comboHint } from '../../lib/keybindings/manifest'

  interface Props {
    variant: 'bar' | 'field'
    state: VoiceState
    rmsRef: { current: number }
    onCancel: () => void
    onConfirm: () => void
    onToggle: () => void
    disabled?: boolean
    rawAudio?: boolean
    waiting?: boolean
    idleTooltip?: string
    showMic?: boolean
    micTextarea?: boolean
    progressPct?: number | null
    partial?: VoicePartial | null
  }

  let {
    variant,
    state,
    rmsRef,
    onCancel,
    onConfirm,
    onToggle,
    disabled = false,
    rawAudio = false,
    waiting = false,
    idleTooltip = `Voice input (${comboHint('voice.toggle-recorder')})`,
    showMic = true,
    micTextarea = false,
    progressPct = null,
    partial = null,
  }: Props = $props()

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (state === 'idle' || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
    event.preventDefault()
    event.stopImmediatePropagation()
    onCancel()
  }

  const ownerWindow = getOwnerWindow();
  $effect(() => on(ownerWindow, "keydown", handleWindowKeydown));
</script>

{#if variant === 'bar'}
  {#if state !== 'idle'}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button {...tooltipProps}
        type="button"
        onmousedown={(e) => e.preventDefault()}
        onclick={onCancel}
        aria-label="Cancel voice input"
        class="rc-bar-mic rounded-full! pointer-coarse:tap-area bg-(--solus-surface-active) text-(--solus-text-secondary) transition-[color,transform] duration-150 ease-out hover:text-(--solus-text-primary) active:scale-[0.96]"
      ><XIcon size={14} /></button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={{ label: 'Cancel', shortcut: 'Esc' }} />
    </TooltipUI.Root>
    <span class="mx-1 flex min-w-16 flex-1 items-center gap-2">
      {#if state === 'recording'}
        <span class={partial ? "w-16 shrink-0" : "flex-1"} aria-hidden="true">
          <WaveformVisualizer {rmsRef} color="var(--solus-text-secondary)" />
        </span>
      {/if}
      {#if partial}<VoiceTranscriptPreview {partial} compact />{/if}
    </span>
  {/if}
  {#if state === 'recording'}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button {...tooltipProps}
        type="button"
        onmousedown={(e) => e.preventDefault()}
        onclick={onConfirm}
        aria-label={rawAudio ? "Attach recording" : "Finish listening and transcribe"}
        class="rc-bar-mic rounded-full! pointer-coarse:tap-area bg-(--solus-text-primary) text-(--solus-input-pill-bg) transition-[opacity,transform] duration-150 ease-out hover:opacity-85 active:scale-[0.96]"
      ><CheckIcon size={14} strokeWidth={3} /></button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={{ label: rawAudio ? 'Attach recording' : 'Finish', shortcut: comboHint('voice.toggle-recorder') }} />
    </TooltipUI.Root>
  {:else if state === 'transcribing'}
    {#if rawAudio}
      <button type="button" onclick={onCancel} aria-label="Cancel audio attachment" class="rc-bar-mic pointer-coarse:tap-area text-(--solus-text-secondary)"><XIcon size={14} /></button>
    {/if}
    <button
      type="button"
      disabled
      aria-label={rawAudio ? "Attaching audio" : "Finishing transcription"}
      class="rc-bar-mic text-(--solus-mic-color)"
    ><SpinnerGapIcon size={14} class="animate-spin" /></button>
  {:else if showMic}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button {...tooltipProps}
      type="button"
      onmousedown={(e) => e.preventDefault()}
      onclick={onToggle}
      {disabled}
      aria-label={rawAudio ? "Record audio to attach" : "Voice input"}
      class="rc-bar-mic pointer-coarse:tap-area transition-[background-color,color,opacity,transform] duration-150 ease-out enabled:hover:bg-(--solus-surface-hover) enabled:active:scale-[0.96]"
      style="{waiting
        ? 'background:var(--solus-accent);'
        : progressPct !== null
          ? `background:conic-gradient(var(--solus-accent) ${progressPct * 3.6}deg, var(--solus-mic-bg) 0deg);`
          : ''}color:{disabled
        ? 'var(--solus-mic-disabled)'
        : waiting
          ? 'var(--solus-text-on-accent)'
          : 'var(--solus-mic-color)'};opacity:{disabled ? 0.4 : 1}"
    >{#if rawAudio}<AudioLines size={16} />{:else if progressPct !== null}<span class="flex size-[1.625rem] items-center justify-center rounded-md bg-(--solus-input-pill-bg)"><MicrophoneIcon size={14} /></span>{:else}<MicrophoneIcon size={14} />{/if}</button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={idleTooltip} />
    </TooltipUI.Root>
  {/if}
{:else if state === 'recording'}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props: tooltipProps })}
        <button {...tooltipProps}
    type="button"
    class="rc-row"
    onmousedown={(e) => e.preventDefault()}
    onclick={onConfirm}
    aria-label="Finish listening and transcribe"
  >
    <span class="rc-waveform">
      {#if partial && (partial.stable || partial.tentative)}
        <VoiceTranscriptPreview {partial} compact />
      {:else}
        <WaveformVisualizer {rmsRef} color="var(--solus-text-secondary)" />
      {/if}
    </span>
    <span class="recording-stop recording-stop--field" aria-hidden="true"><MicrophoneIcon size={13} class="recording-mic-pulse" /></span>
  </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content value={"Click to transcribe · Esc to cancel"} />
  </TooltipUI.Root>
{:else if state === 'transcribing'}
  <button
    type="button"
    class="rc-mic"
    class:rc-mic--textarea={micTextarea}
    disabled
    aria-label="Transcribing…"
  ><SpinnerGapIcon size={14} class="animate-spin" /></button>
{:else if showMic}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props: tooltipProps })}
        <button {...tooltipProps}
    type="button"
    class="rc-mic"
    class:rc-mic--textarea={micTextarea}
    {disabled}
    onmousedown={(e) => e.preventDefault()}
    onclick={onToggle}
    aria-label="Voice input"
    style={progressPct !== null
      ? `background:conic-gradient(var(--solus-accent) ${progressPct * 3.6}deg, transparent 0deg)`
      : undefined}
  ><MicrophoneIcon size={14} /></button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content value={idleTooltip} />
  </TooltipUI.Root>
{/if}

<style>
  .recording-stop {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    border: 0.0625rem solid var(--solus-accent-border-medium);
    border-radius: var(--radius-lg);
    background: transparent;
    color: var(--solus-accent);
    transition:
      border-color 150ms ease-out,
      opacity 150ms ease-out,
      scale 150ms ease-out;
  }
  .recording-stop:hover {
    border-color: var(--solus-accent);
  }
  .recording-stop:active {
    scale: 0.96;
  }
  .rc-bar-mic {
    display: flex;
    width: 1.875rem;
    height: 1.875rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius-lg);
  }
  :global(.recording-mic-pulse) {
    animation: recording-mic-pulse 950ms ease-in-out infinite alternate;
    will-change: opacity;
  }
  @keyframes recording-mic-pulse {
    from {
      opacity: 0.75;
    }
    to {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.recording-mic-pulse) {
      animation: none;
      opacity: 1;
      will-change: auto;
    }
  }

  .rc-row {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    gap: 0.375rem;
    width: 100%;
    padding: 0 calc(var(--rc-mic-right, 0.25rem) + 2.125rem) 0 0.5rem;
    border-radius: inherit;
    color: var(--solus-text-secondary);
    cursor: pointer;
  }
  .rc-waveform {
    flex: 1;
    min-width: 0;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .recording-stop--field {
    position: absolute;
    right: var(--rc-mic-right, 0.25rem);
    top: 50%;
    transform: translateY(-50%);
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 50%;
  }

  .rc-mic {
    position: absolute;
    right: var(--rc-mic-right, 0.25rem);
    top: 50%;
    transform: translateY(-50%);
    width: 1.75rem;
    height: 1.75rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: transparent;
    color: var(--solus-mic-color);
    cursor: pointer;
    transition:
      background var(--duration-base) var(--ease-premium),
      color var(--duration-base) var(--ease-premium);
  }
  .rc-mic--textarea {
    top: var(--rc-mic-top, 1rem);
  }
  .rc-mic:hover:not(:disabled) {
    background: var(--solus-mic-bg);
  }
  .rc-mic:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  @media (pointer: coarse) {
    .rc-bar-mic {
      width: 2.25rem;
      height: 2.25rem;
    }
  }</style>
