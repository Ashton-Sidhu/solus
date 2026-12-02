<script lang="ts">
  import { tick } from "svelte";
  import { ArrowUpRight, ChevronLeft, ChevronRight, Eraser, Pencil, Type, Undo2, X } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { Toggle } from "../ui/toggle";
  import { DraftImageDrawing, LABEL_SIZE, labelBox, labelInputPlacement, drawingCanvasSize, type DrawingTool } from "./lib/draft-image-drawing";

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
  let marksCanvas: HTMLCanvasElement;
  let arrowCanvas: HTMLCanvasElement;
  let labelInput: HTMLInputElement;
  let labelDraft = $state<{
    clientX: number;
    clientY: number;
    color: string;
    left: number;
    top: number;
    maxWidth: number;
  } | null>(null);
  const labelNote = labelBox(LABEL_SIZE);
  let labelText = $state("");
  let drawing: DraftImageDrawing | undefined;
  let dimensions = $state<{ width: number; height: number } | null>(null);
  let editing = $state(false);
  let hasMarks = $state(false);
  let isSaving = $state(false);
  let error = $state("");
  let color = $state(colors[0].value);
  let tool = $state<DrawingTool>("draw");
  let paintTool: Exclude<DrawingTool, "erase"> = "draw";
  const tools = [
    { value: "draw", name: "Draw", shortcut: "D", icon: Pencil },
    { value: "arrow", name: "Arrow", shortcut: "A", icon: ArrowUpRight },
    { value: "text", name: "Text", shortcut: "T", icon: Type },
    { value: "erase", name: "Erase", shortcut: "E", icon: Eraser },
  ] as const;

  function selectTool(next: DrawingTool) {
    tool = next;
    if (next !== "erase") paintTool = next;
  }

  async function startLabel(event: PointerEvent) {
    const markColor = strokeColor();
    labelDraft = {
      clientX: event.clientX,
      clientY: event.clientY,
      color: markColor,
      ...labelInputPlacement(marksCanvas.getBoundingClientRect(), event.clientX, event.clientY),
    };
    labelText = "";
    await tick();
    labelInput?.focus();
  }

  function finishLabel(keep: boolean) {
    if (keep && labelDraft) drawing?.addLabel(labelDraft, labelText);
    labelDraft = null;
    labelText = "";
    hasMarks = drawing?.hasMarks ?? false;
    marksCanvas?.focus();
  }
  const canNavigate = $derived(!!onNavigate && (position?.count ?? 0) > 1 && !isSaving && !(editing && (hasMarks || labelDraft)));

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
    selectTool("draw");
    labelDraft = null;
    error = "";
    drawing = undefined;
    await tick();
    annotateButton?.focus();
  }

  function navigate(direction: -1 | 1) {
    if (!canNavigate || drawing?.isDrawing) return;
    if (editing) exitEdit();
    dimensions = null;
    onNavigate?.(direction);
  }

  function strokeColor(): string {
    if (color !== "theme") return color;
    return getComputedStyle(dialog).getPropertyValue("--primary").trim() || "#2563eb";
  }

  function undo() {
    drawing?.undo();
    hasMarks = drawing?.hasMarks ?? false;
  }

  /** Done: keep the marks and close the preview in one step. */
  async function save() {
    if (!editing || isSaving || drawing?.isDrawing) return;
    if (labelDraft) finishLabel(true);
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
    if (labelDraft && event.key === "Escape") {
      event.preventDefault();
      finishLabel(false);
      return;
    }
    if (event.target === labelInput) return;
    if (mod && !event.shiftKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
    } else if (event.key === "Enter" && !event.shiftKey && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      void save();
    } else if (!mod && !event.altKey) {
      const next = tools.find(({ shortcut }) => shortcut.toLowerCase() === event.key.toLowerCase());
      if (next) selectTool(next.value);
    }
  }
</script>

<!-- The toolbar floats above the image when there is room. In a narrow
     preview it reserves its own space so wrapped controls stay visible. -->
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
    if (labelDraft) finishLabel(false);
    else close();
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

  <div class="relative flex min-w-0 flex-col items-center">
    {#if editing}
      <div class="z-10 mb-2 flex w-max max-w-[calc(100cqw-7rem)] flex-col items-center gap-1 @min-[48rem]:absolute @min-[48rem]:bottom-full @min-[48rem]:left-1/2 @min-[48rem]:max-w-[calc(100cqw-2rem)] @min-[48rem]:-translate-x-1/2 rounded-lg border border-border bg-popover p-1 text-workspace-chrome font-medium text-popover-foreground shadow-lg">
        <div class="flex flex-wrap items-center justify-center gap-1">
          <div role="group" aria-label="Drawing tool" class="flex items-center gap-0.5">
            {#each tools as option (option.value)}
              <Toggle size="sm" class="text-[length:inherit]" aria-label={`${option.name} (${option.shortcut})`}
                title={`${option.name} (${option.shortcut})`} disabled={isSaving}
                bind:pressed={() => tool === option.value, (pressed) => { if (pressed) selectTool(option.value); }}>
                <option.icon /><span class="@max-[40rem]:sr-only">{option.name}</span>
              </Toggle>
            {/each}
          </div>
          <div role="radiogroup" aria-label="Mark color" class="flex items-center px-1">
            {#each colors as swatch (swatch.value)}
              <button type="button" role="radio" aria-label={swatch.label} title={swatch.label}
                aria-checked={tool !== "erase" && color === swatch.value} disabled={isSaving}
                class="grid size-7 place-items-center rounded-md hover:bg-muted aria-checked:bg-muted disabled:opacity-50"
                onclick={() => { color = swatch.value; selectTool(paintTool); }}>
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
    {/if}
    <div class="relative">
      {#if !editing && onSave}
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
        class="block max-h-[max(6rem,calc(100dvh-12rem))] max-w-[calc(100cqw-8rem)] rounded-lg object-contain shadow-2xl"
        onload={() => { dimensions = { width: image.naturalWidth, height: image.naturalHeight }; }}
        onerror={() => { error = "Could not load the image."; }}
      />
      {#if editing && dimensions}
        {@const canvasSize = drawingCanvasSize(image, dimensions)}
        <canvas
          bind:this={arrowCanvas}
          width={canvasSize.width}
          height={canvasSize.height}
          class="pointer-events-none absolute inset-0 size-full rounded-lg"
          aria-hidden="true"
        ></canvas>
        <canvas
          bind:this={marksCanvas}
          {@attach (element) => { drawing = new DraftImageDrawing(element, arrowCanvas); }}
          width={canvasSize.width}
          height={canvasSize.height}
          tabindex="-1"
          class="absolute inset-0 size-full touch-none rounded-lg outline-none"
          class:cursor-crosshair={tool !== "text"}
          class:cursor-text={tool === "text"}
          aria-label="Mark up {label}"
          onpointerdown={(event) => {
            if (isSaving || event.button !== 0 || drawing?.isDrawing) return;
            if (labelDraft) finishLabel(true);
            if (tool === "text") void startLabel(event);
            else drawing?.start(event, tool, strokeColor());
            hasMarks = drawing?.hasMarks ?? false;
          }}
          onmousedown={(event) => {
            // The click's mousedown comes after pointerdown and would move focus from the new label input to the canvas.
            if (labelDraft) event.preventDefault();
          }}
          onpointermove={(event) => { if (!isSaving) drawing?.move(event); }}
          onpointerup={(event) => {
            drawing?.end(event);
            hasMarks = drawing?.hasMarks ?? false;
          }}
          onpointercancel={(event) => drawing?.end(event)}
          onlostpointercapture={(event) => drawing?.end(event)}
        ></canvas>
        {#if labelDraft}
          <!-- The input is the label as it will be drawn: a white note with the caret at the click.
               The note is part of the image, so it stays white in dark mode. The ring in the mark color
               shows only while the label is typed. -->
          <form class="absolute z-10 flex" style:left="{labelDraft.left}px" style:top="{labelDraft.top}px"
            style:max-width="{labelDraft.maxWidth}px"
            onsubmit={(event) => { event.preventDefault(); finishLabel(true); }}>
            <input bind:this={labelInput} bind:value={labelText} type="text" maxlength="160"
              aria-label="Image label" placeholder="Type a label"
              style:height="{labelNote.height}px" style:padding-inline="{labelNote.paddingX}px"
              style:border-radius="{labelNote.radius}px" style:font-size="{LABEL_SIZE}px"
              style:box-shadow="0 0 0 2px {labelDraft.color}, 0 2px 6px rgb(0 0 0 / 0.18)"
              class="field-sizing-content max-w-full min-w-[4ch] bg-white leading-5 font-medium text-stone-900 outline-none placeholder:text-stone-400" />
          </form>
        {/if}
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
