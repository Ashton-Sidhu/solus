<script lang="ts">
  import CodeEditor from "../code-editor/CodeEditor.svelte";
  import EditorField from "../code-editor/EditorField.svelte";
  import { Input } from "../ui/input";
  import { EYEBROW } from "./lib/rail-styles";

  interface Props {
    script: string;
    timeoutSeconds: number | null;
    isEditing: boolean;
    onCommit: () => void;
  }
  let {
    script = $bindable(),
    timeoutSeconds = $bindable(),
    isEditing,
    onCommit,
  }: Props = $props();

  const hasScript = $derived(script.trim() !== "");

  function leaveScript(event: FocusEvent & { currentTarget: HTMLElement }) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    onCommit();
  }

  function commitTimeout() {
    timeoutSeconds = Math.min(600, Math.max(1, Math.round(timeoutSeconds || 60)));
    onCommit();
  }
</script>

<div class="mt-8.5 flex flex-col gap-3.5">
  <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5">
    <span class="{EYEBROW} shrink-0">Pre-run script</span>
    <span class="text-xs text-muted-foreground/80">
      {hasScript ? "" : "optional, "}exit 0 starts the agent, any other exit skips the run
    </span>
    {#if !isEditing}
      <span class="shrink-0 text-xs text-muted-foreground/80 @min-[36rem]:ml-auto">
        Stops after {timeoutSeconds ?? 60} seconds
      </span>
    {/if}
  </div>

  {#if !isEditing}
    <div class="overflow-hidden rounded-lg border border-(--solus-tool-border)">
      <CodeEditor value={script} readOnly language="shell" size="field" ariaLabel="Pre-run script, read-only" />
    </div>
  {:else}
    <div onfocusout={leaveScript}>
      <EditorField
        label="Pre-run script"
        language="shell"
        value={script}
        onChange={(next) => (script = next)}
        maxLength={32768}
        placeholder={'[ -n "$(git fetch --dry-run 2>&1)" ]'}
        onSubmit={onCommit}
      />
    </div>
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
      <label class="flex items-center gap-2">
        Stop after
        <Input
          type="number"
          min="1"
          max="600"
          step="1"
          bind:value={timeoutSeconds}
          onblur={commitTimeout}
          aria-label="Script time limit in seconds"
          class="h-6 w-14 rounded-md px-2 tabular-nums text-foreground pointer-coarse:h-10"
        />
        seconds
      </label>
      <span>
        Keep a value between runs in the
        <code class="font-mono text-(--solus-text-secondary)">SOLUS_GATE_STATE_FILE</code> file
      </span>
    </div>
  {/if}
</div>
