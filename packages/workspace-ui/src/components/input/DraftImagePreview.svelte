<script lang="ts">
  import { Eraser, Pencil, Undo2, X } from "@lucide/svelte";
  import { DraftImageDrawing } from "./lib/draft-image-drawing";

  let { src, label, onClose, onSave }: {
    src: string;
    label: string;
    onClose: () => void;
    onSave?: (render: () => Promise<Blob>) => Promise<void>;
  } = $props();

  const colors = [
    { label: "Red", value: "#ef4444" },
    { label: "Yellow", value: "#facc15" },
    { label: "Blue", value: "#3b82f6" },
    { label: "White", value: "#ffffff" },
  ];
  let image: HTMLImageElement;
  let drawing: DraftImageDrawing | undefined;
  let dimensions = $state<{ width: number; height: number } | null>(null);
  let editing = $state(false);
  let canUndo = $state(false);
  let isSaving = $state(false);
  let error = $state("");
  let color = $state(colors[0].value);
  let erases = $state(false);

  function close(dialog: HTMLDialogElement) {
    if (isSaving) return;
    dialog.close();
    onClose();
  }

  function undo() {
    drawing?.undo();
    canUndo = drawing?.hasMarks ?? false;
  }

  async function save(dialog: HTMLDialogElement) {
    if (!drawing || !canUndo || !onSave || isSaving) return;
    const currentDrawing = drawing;
    isSaving = true;
    error = "";
    try {
      await onSave(() => currentDrawing.flatten(image));
      dialog.close();
      onClose();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not save the edited image.";
    } finally {
      isSaving = false;
    }
  }

  function handleKeys(event: KeyboardEvent) {
    if (!editing || isSaving || event.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
    } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
      if (event.key.toLowerCase() === "d") erases = false;
      if (event.key.toLowerCase() === "e") erases = true;
    }
  }
</script>

<dialog
  {@attach (element) => {
    element.showModal();
    return () => element.close();
  }}
  aria-label={label}
  data-solus-ui
  class="fixed m-auto max-h-[96vh] max-w-[95vw] overflow-auto rounded-xl bg-card p-3 text-foreground shadow-xl backdrop:bg-black/75"
  oncancel={(event) => { event.preventDefault(); close(event.currentTarget); }}
  onclick={(event) => { if (event.target === event.currentTarget) close(event.currentTarget); }}
  onkeydown={handleKeys}
>
  <div class="space-y-2">
    <div class="flex min-w-0 items-center gap-2">
      <span class="min-w-0 flex-1 truncate text-workspace-chrome">{label}</span>
      {#if onSave && !editing}
        <button
          type="button"
          title="Draw on image"
          aria-label="Draw on image"
          class="grid size-8 place-items-center rounded-md hover:bg-muted disabled:opacity-50"
          disabled={!dimensions}
          onclick={() => { editing = true; }}
        ><Pencil size={16} /></button>
      {/if}
      <button
        type="button"
        aria-label={editing ? "Cancel drawing" : "Close preview"}
        title={editing ? "Cancel drawing (Esc)" : "Close preview (Esc)"}
        class="grid size-8 place-items-center rounded-md hover:bg-muted disabled:opacity-50"
        disabled={isSaving}
        onclick={(event) => {
          const dialog = event.currentTarget.closest("dialog");
          if (dialog) close(dialog);
        }}
      ><X size={18} /></button>
    </div>
    {#if editing}
      <div class="flex flex-wrap items-center gap-1.5 text-workspace-chrome">
        <button type="button" aria-label="Draw" title="Draw (D)" aria-pressed={!erases} disabled={isSaving}
          class="grid size-8 place-items-center rounded-md hover:bg-muted aria-pressed:bg-muted"
          {@attach (element) => element.focus()}
          onclick={() => { erases = false; }}><Pencil size={16} /></button>
        <button type="button" aria-label="Erase" title="Erase (E)" aria-pressed={erases} disabled={isSaving}
          class="grid size-8 place-items-center rounded-md hover:bg-muted aria-pressed:bg-muted"
          onclick={() => { erases = true; }}><Eraser size={16} /></button>
        {#each colors as swatch (swatch.label)}
          <button type="button" aria-label={swatch.label} aria-pressed={!erases && color === swatch.value}
            title={swatch.label} disabled={isSaving}
            class="grid size-7 place-items-center rounded-full border border-transparent aria-pressed:border-current"
            onclick={() => { color = swatch.value; erases = false; }}>
            <span class="size-4 rounded-full border border-foreground/25" style:background={swatch.value}></span>
          </button>
        {/each}
        <button type="button" aria-label="Undo stroke" title="Undo stroke" disabled={!canUndo || isSaving}
          class="grid size-8 place-items-center rounded-md hover:bg-muted disabled:opacity-50" onclick={undo}><Undo2 size={16} /></button>
        <button type="button" disabled={!canUndo || isSaving}
          class="ml-auto rounded-md bg-primary px-3 py-1 text-primary-foreground disabled:opacity-50"
          onclick={(event) => {
            const dialog = event.currentTarget.closest("dialog");
            if (dialog) void save(dialog);
          }}>{isSaving ? "Saving…" : "Done"}</button>
      </div>
    {/if}
    {#if error}<p role="alert" class="text-workspace-chrome text-destructive">{error}</p>{/if}
    <div class="relative mx-auto w-fit overflow-hidden rounded-md">
      <img
        bind:this={image}
        {src}
        crossorigin={onSave ? "anonymous" : undefined}
        alt={label}
        class="block max-h-[75vh] max-w-[88vw] object-contain"
        onload={() => { dimensions = { width: image.naturalWidth, height: image.naturalHeight }; }}
        onerror={() => { error = "Could not load the image."; }}
      />
      {#if editing && dimensions}
        <canvas
          {@attach (element) => { drawing = new DraftImageDrawing(element); }}
          width={dimensions.width}
          height={dimensions.height}
          class="absolute inset-0 size-full touch-none cursor-crosshair"
          aria-label="Image drawing area"
          onpointerdown={(event) => {
            if (isSaving) return;
            drawing?.start(event, erases ? null : color);
            canUndo = drawing?.hasMarks ?? false;
          }}
          onpointermove={(event) => { if (!isSaving) drawing?.move(event); }}
          onpointerup={(event) => drawing?.end(event)}
          onpointercancel={(event) => drawing?.end(event)}
          onlostpointercapture={(event) => drawing?.end(event)}
        ></canvas>
      {/if}
    </div>
  </div>
</dialog>
