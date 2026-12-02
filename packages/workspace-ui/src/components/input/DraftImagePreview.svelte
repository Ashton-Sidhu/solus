<script lang="ts">
  import { tick } from "svelte";
  import { ChevronLeft, ChevronRight, Eraser, Pencil, Undo2, X } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { Toggle } from "../ui/toggle";
  import { DraftImageDrawing } from "./lib/draft-image-drawing";

  let { src, label, position, onNavigate, onClose, onSave }: {
    src: string;
    label: string;
    /** Where this image is among the draft's images, when there is more than one. */
    position?: { index: number; count: number };
    onNavigate?: (direction: -1 | 1) => void;
    onClose: () => void;
    onSave?: (render: () => Promise<Blob>) => Promise<void>;
  } = $props();

  // "Theme" paints in the primary color of the current theme.
  const colors = [
    { label: "Theme color", value: "theme" },
    { label: "Red", value: "#ef4444" },
    { label: "Orange", value: "#f59e0b" },
    { label: "Green", value: "#22c55e" },
    { label: "White", value: "#ffffff" },
    { label: "Black", value: "#000000" },
  ];
  let dialog: HTMLDialogElement;
  let image: HTMLImageElement;
  let annotateButton = $state<HTMLElement | null>(null);
  let drawing: DraftImageDrawing | undefined;
  let dimensions = $state<{ width: number; height: number } | null>(null);
  let editing = $state(false);
  let hasMarks = $state(false);
  let isSaving = $state(false);
  let error = $state("");
  let color = $state(colors[0].value);
  let erases = $state(false);
  const canNavigate = $derived(!!onNavigate && (position?.count ?? 0) > 1 && !isSaving && !(editing && hasMarks));

  function close() {
    if (isSaving) return;
    dialog.close();
    onClose();
  }

  /** Leaves drawing mode and stays on the image. The marks are discarded. */
  async function exitEdit() {
    if (isSaving) return;
    editing = false;
    hasMarks = false;
    erases = false;
    error = "";
    drawing = undefined;
    await tick();
    annotateButton?.focus();
  }

  function navigate(direction: -1 | 1) {
    if (!canNavigate) return;
    if (editing) exitEdit();
    dimensions = null;
    onNavigate?.(direction);
  }

  function strokeColor(): string | null {
    if (erases) return null;
    if (color !== "theme") return color;
    return getComputedStyle(dialog).getPropertyValue("--primary").trim() || "#2563eb";
  }

  function undo() {
    drawing?.undo();
    hasMarks = drawing?.hasMarks ?? false;
  }

  /** Done: keep the marks and close the preview in one step. */
  async function save() {
    if (!editing || isSaving) return;
    if (!drawing || !hasMarks || !onSave) {
      close();
      return;
    }
    const currentDrawing = drawing;
    isSaving = true;
    error = "";
    try {
      await onSave(() => currentDrawing.flatten(image));
      isSaving = false;
      close();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The drawing could not be saved. Try again or cancel.";
    } finally {
      isSaving = false;
    }
  }

  /** Keys while the image is only shown: arrows step, D starts annotating. */
  function handlePreviewKeys(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft") navigate(-1);
    else if (event.key === "ArrowRight") navigate(1);
    else if (event.key.toLowerCase() === "d" && onSave && dimensions && !isSaving) {
      event.preventDefault();
      editing = true;
    }
  }

  function handleKeys(event: KeyboardEvent) {
    if (event.isComposing || event.defaultPrevented) return;
    const mod = event.metaKey || event.ctrlKey;
    if (!editing) {
      handlePreviewKeys(event);
      return;
    }
    if (isSaving) return;
    if (mod && !event.shiftKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
    } else if (event.key === "Enter" && !event.shiftKey && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      void save();
    } else if (!mod && !event.altKey) {
      if (event.key.toLowerCase() === "d") erases = false;
      if (event.key.toLowerCase() === "e") erases = true;
    }
  }
</script>

<!-- The image, its name, and the controls around it stay where they are when
     drawing starts. The drawing toolbar floats above the image. -->
<dialog
  bind:this={dialog}
  {@attach (element) => {
    element.showModal();
    return () => element.close();
  }}
  aria-label={label}
  data-solus-ui
  class="@container m-0 size-full max-h-none max-w-none items-center justify-center overflow-hidden border-0 bg-transparent p-0 text-white backdrop:media-backdrop open:flex"
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
  onclick={(event) => { if (event.target === event.currentTarget && !editing) close(); }}
  onkeydown={handleKeys}
>
  <button
    type="button"
    aria-label="Close image preview"
    title="Close (Esc)"
    class="absolute top-3 right-3 z-20 grid size-10 place-items-center rounded-lg border border-white/15 bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-50"
    disabled={isSaving}
    {@attach (element) => element.focus()}
    onclick={close}
  ><X size={20} /></button>

  {#if position && position.count > 1}
    <button
      type="button"
      aria-label="Previous image"
      title="Previous image (Left arrow)"
      class="absolute top-1/2 left-3 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-30"
      disabled={!canNavigate}
      onclick={() => navigate(-1)}
    ><ChevronLeft size={22} /></button>
    <button
      type="button"
      aria-label="Next image"
      title="Next image (Right arrow)"
      class="absolute top-1/2 right-3 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-30"
      disabled={!canNavigate}
      onclick={() => navigate(1)}
    ><ChevronRight size={22} /></button>
  {/if}

  <div class="flex min-w-0 flex-col items-center">
    <div class="relative">
      {#if editing}
        <div class="absolute bottom-full left-1/2 z-10 mb-2 flex w-max max-w-[calc(100cqw-2rem)] -translate-x-1/2 flex-col items-center gap-1 rounded-lg border border-border bg-popover p-1 text-workspace-chrome font-medium text-popover-foreground shadow-lg">
          <div class="flex flex-wrap items-center justify-center gap-1">
            <div role="group" aria-label="Drawing tool" class="flex items-center gap-0.5">
              <Toggle size="sm" class="text-[length:inherit]" aria-label="Draw freehand (D)" title="Draw (D)" disabled={isSaving}
                bind:pressed={() => !erases, (pressed) => { if (pressed) erases = false; }}><Pencil /><span class="@max-[40rem]:sr-only">Draw</span></Toggle>
              <Toggle size="sm" class="text-[length:inherit]" aria-label="Erase (E)" title="Erase (E)" disabled={isSaving}
                bind:pressed={() => erases, (pressed) => { if (pressed) erases = true; }}><Eraser /><span class="@max-[40rem]:sr-only">Erase</span></Toggle>
            </div>
            <div role="radiogroup" aria-label="Stroke color" class="flex items-center px-1">
              {#each colors as swatch (swatch.value)}
                <button type="button" role="radio" aria-label={swatch.label} title={swatch.label}
                  aria-checked={!erases && color === swatch.value} disabled={isSaving}
                  class="grid size-7 place-items-center rounded-md hover:bg-muted aria-checked:bg-muted disabled:opacity-50"
                  onclick={() => { color = swatch.value; erases = false; }}>
                  <span class="size-4 rounded-full ring-1 ring-foreground/20 ring-inset" style:background={swatch.value === "theme" ? "var(--primary)" : swatch.value}></span>
                </button>
              {/each}
            </div>
            <Button variant="ghost" size="sm" class="text-[length:inherit]" aria-label="Undo" title="Undo (⌘Z)"
              disabled={!hasMarks || isSaving} onclick={undo}><Undo2 /><span class="@max-[40rem]:sr-only">Undo</span></Button>
            <Button variant="ghost" size="sm" class="text-[length:inherit]" title="Leave drawing without saving"
              disabled={isSaving} onclick={() => void exitEdit()}>Cancel</Button>
            <Button size="sm" class="text-[length:inherit]" title="Save and close (Enter)" disabled={isSaving}
              {@attach (element: HTMLElement) => element.focus()}
              onclick={() => void save()}>{isSaving ? "Saving…" : "Done"}</Button>
          </div>
          {#if error}<p role="alert" class="px-2 pb-1 text-chrome-dense text-destructive">{error}</p>{/if}
        </div>
      {:else if onSave}
        <!-- Annotate sits where the drawing toolbar opens, so the toolbar takes its place. -->
        <Button
          bind:ref={annotateButton}
          size="sm"
          class="absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 text-workspace-chrome font-medium shadow-lg"
          title="Annotate (D)"
          disabled={!dimensions || isSaving}
          onclick={() => (editing = true)}
        ><Pencil />Annotate<kbd class="-mr-0.5 rounded bg-black/15 px-1 font-sans text-[0.6875rem] leading-4">D</kbd></Button>
      {/if}
      <img
        bind:this={image}
        {src}
        crossorigin={onSave ? "anonymous" : undefined}
        alt={label}
        class="block max-h-[calc(100dvh-10rem)] max-w-[calc(100cqw-8rem)] rounded-lg object-contain shadow-2xl"
        onload={() => { dimensions = { width: image.naturalWidth, height: image.naturalHeight }; }}
        onerror={() => { error = "Could not load the image."; }}
      />
      {#if editing && dimensions}
        <canvas
          {@attach (element) => { drawing = new DraftImageDrawing(element); }}
          width={dimensions.width}
          height={dimensions.height}
          class="absolute inset-0 size-full touch-none cursor-crosshair rounded-lg"
          aria-label="Draw on {label}"
          onpointerdown={(event) => {
            if (isSaving) return;
            drawing?.start(event, strokeColor());
            hasMarks = drawing?.hasMarks ?? false;
          }}
          onpointermove={(event) => { if (!isSaving) drawing?.move(event); }}
          onpointerup={(event) => drawing?.end(event)}
          onpointercancel={(event) => drawing?.end(event)}
          onlostpointercapture={(event) => drawing?.end(event)}
        ></canvas>
      {/if}
    </div>
    <div class="mt-2 flex max-w-[calc(100cqw-8rem)] items-center gap-1.5 text-workspace-chrome text-white/80">
      <span class="min-w-0 truncate">{label}</span>
      {#if position && position.count > 1}
        <span class="shrink-0 tabular-nums">({position.index + 1}/{position.count})</span>
      {/if}
    </div>
    {#if error && !editing}<p role="alert" class="mt-1 text-workspace-chrome text-red-300">{error}</p>{/if}
  </div>
</dialog>
