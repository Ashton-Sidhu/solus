<script lang="ts">
  import { tick } from "svelte";
  import { ArrowUpRight, Eraser, Pencil, Type, Undo2 } from "@lucide/svelte";
  import MediaViewerBar from "../media/MediaViewerBar.svelte";
  import { ignoreOpeningClicks } from "../media/lib/opening-click";
  import { Button } from "../ui/button";
  import { Toggle } from "../ui/toggle";
  import { DraftImageDrawing, LABEL_SIZE, labelBox, labelInputPlacement, drawingCanvasSize, type DrawingTool } from "./lib/draft-image-drawing";

  let { src, label, position, onNavigate, onClose, onSave }: {
    src: string;
    label: string;
    position?: { index: number; count: number };
    onNavigate?: (direction: -1 | 1) => void;
    onClose: () => void;
    onSave?: (render: () => Promise<Blob>) => Promise<void>;
  } = $props();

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
  const canNavigate = $derived(!!onNavigate && (position?.count ?? 0) > 1);

  function close() {
    if (isSaving) return;
    dialog.close();
    onClose();
  }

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
    if (!canNavigate) return;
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

  function closeFromBackdrop(event: MouseEvent) {
    if (!editing && event.target instanceof Element && !event.target.closest("[data-viewer-part]")) close();
  }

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

<dialog
  bind:this={dialog}
  {@attach ignoreOpeningClicks}
  {@attach (element) => {
    element.showModal();
    return () => element.close();
  }}
  aria-label={label}
  data-solus-ui
  class="no-drag @container m-0 size-full max-h-none max-w-none flex-col overflow-hidden border-0 bg-transparent p-0 text-white backdrop:media-backdrop open:flex"
  oncancel={(event) => {
    event.preventDefault();
    if (labelDraft) finishLabel(false);
    else close();
  }}
  onclick={closeFromBackdrop}
  onkeydown={handleKeys}
>
  <div class="flex min-h-0 flex-1 items-center justify-center px-4 pt-[max(1rem,var(--solus-titlebar-height))] pb-4 [container-type:size]">
    <div data-viewer-part class="relative">
      <img
        bind:this={image}
        {src}
        crossorigin={onSave ? "anonymous" : undefined}
        alt={label}
        class="block max-h-[100cqh] max-w-[100cqw] rounded-lg bg-background object-contain"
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
  </div>

  {#if error}<p role="alert" data-viewer-part class="mx-auto shrink-0 px-3 pb-2 text-center text-workspace-chrome text-red-300">{error}</p>{/if}

  {#if editing}
    <MediaViewerBar>
      <div class="flex min-w-0 flex-wrap items-center justify-center gap-1">
        <div role="group" aria-label="Drawing tool" class="flex items-center gap-0.5">
          {#each tools as option (option.value)}
            <Toggle size="lg" class="text-[length:inherit] aria-pressed:bg-white/15 data-[state=on]:bg-white/15" aria-label={`${option.name} (${option.shortcut})`}
              title={`${option.name} (${option.shortcut})`} disabled={isSaving}
              bind:pressed={() => tool === option.value, (pressed) => { if (pressed) selectTool(option.value); }}>
              <option.icon class="size-3.5" /><span class="@max-[48rem]:sr-only">{option.name}</span>
            </Toggle>
          {/each}
        </div>
        <span class="mx-1 h-5 w-px shrink-0 bg-white/15 @max-[48rem]:hidden"></span>
        <div role="radiogroup" aria-label="Mark color" class="flex items-center @max-[36rem]:order-last">
          {#each colors as swatch (swatch.value)}
            <button type="button" role="radio" aria-label={swatch.label} title={swatch.label}
              aria-checked={tool !== "erase" && color === swatch.value} disabled={isSaving}
              class="grid size-8 place-items-center outline-none focus-visible:ring-3 aria-checked:bg-white/20 disabled:opacity-50"
              onclick={() => { color = swatch.value; selectTool(paintTool); }}>
              <span class="size-4 rounded-full ring-1 ring-white/40 ring-inset" style:background={swatch.value === "theme" ? "var(--primary)" : swatch.value}></span>
            </button>
          {/each}
        </div>
        <span class="mx-1 h-5 w-px shrink-0 bg-white/15 @max-[48rem]:hidden"></span>
        <div class="flex items-center gap-1 @max-[28rem]:gap-0">
          <Button variant="ghost" size="lg" aria-label="Undo" title="Undo (⌘Z)"
            disabled={!hasMarks || isSaving} onclick={undo}><Undo2 /><span class="@max-[48rem]:sr-only">Undo</span></Button>
          <Button variant="ghost" size="lg" title="Leave drawing without saving"
            disabled={isSaving} onclick={() => void exitEdit()}>Cancel</Button>
          <Button size="lg" data-primary class="px-3.5" title="Save and close (Enter)" disabled={isSaving}
            {@attach (element: HTMLElement) => element.focus()}
            onclick={() => void save()}>{isSaving ? "Saving…" : "Done"}</Button>
        </div>
      </div>
    </MediaViewerBar>
  {:else}
    {#snippet annotate()}
      <Button
        bind:ref={annotateButton}
        variant="ghost"
        size="lg"
        aria-label="Annotate"
        title="Annotate (D)"
        disabled={!dimensions}
        onclick={() => (editing = true)}
      ><Pencil /><span class="@max-[28rem]:hidden">Annotate</span><kbd class="-mr-0.5 rounded bg-white/15 px-1 font-sans text-[0.6875rem] leading-4 pointer-coarse:hidden">D</kbd></Button>
    {/snippet}
    <MediaViewerBar
      {label}
      {position}
      hasPrevious={canNavigate}
      hasNext={canNavigate}
      onNavigate={navigate}
      closeLabel="Close image preview"
      onClose={close}
      children={onSave ? annotate : undefined}
    />
  {/if}
</dialog>
