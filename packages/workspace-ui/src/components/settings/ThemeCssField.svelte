<script lang="ts">
  import { onDestroy } from "svelte";
  import { THEME_CSS_MAX_LENGTH, themeCssLoadsFiles } from "@solus/contracts/theme-css";
  import { getSettingsContext } from "../../contexts";
  import { applyThemeCss } from "../../contexts/app/theme-css";
  import EditorField from "../code-editor/EditorField.svelte";
  import { Button } from "../ui/button";
  import { themeCssCompletion } from "./lib/theme-css-completion";

  const settings = getSettingsContext();

  let editor: ReturnType<typeof EditorField> | null = $state(null);
  let draft = $state(settings.themeCss);
  const loadsFiles = $derived(themeCssLoadsFiles(draft));
  const isTooLong = $derived(draft.length > THEME_CSS_MAX_LENGTH);
  const isChanged = $derived(draft !== settings.themeCss);

  // The draft paints as it is typed; leaving Settings paints the saved CSS again.
  onDestroy(() => applyThemeCss(settings.themeCss));

  function edit(next: string) {
    draft = next;
    if (!loadsFiles) applyThemeCss(draft);
  }

  function save() {
    if (loadsFiles || isTooLong || !isChanged) return;
    settings.setPersonal("themeCss", draft);
    editor?.focus();
  }

  function clear() {
    draft = "";
    settings.setPersonal("themeCss", "");
    applyThemeCss("");
    editor?.focus();
  }

  function revert() {
    draft = settings.themeCss;
    applyThemeCss(draft);
  }
</script>

<div class="space-y-2">
  <EditorField
    bind:this={editor}
    label="Custom CSS"
    language="css"
    fileName="theme.css"
    value={draft}
    onChange={edit}
    maxLength={THEME_CSS_MAX_LENGTH}
    status={loadsFiles ? { tone: "problem", text: "Loads files" } : null}
    complete={themeCssCompletion}
    placeholder="Type --solus- for a color token, or [ for a stable selector"
    onSubmit={save}
    onCancel={isChanged ? revert : undefined}
  />
  {#if loadsFiles}
    <p role="alert" class="text-xs text-destructive">
      Theme CSS cannot load files: no @import, no image-set(), and url() only with data: or #id.
    </p>
  {/if}
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="min-w-52 flex-1 text-pretty text-xs text-muted-foreground">
      The preview shows as you type. Save with ⌘↩, or press Esc to go back to the saved CSS.
    </p>
    <div class="flex items-center gap-2">
      {#if settings.themeCss}
        <Button size="sm" variant="destructive" class="pointer-coarse:min-h-11" onclick={clear}>Clear</Button>
      {/if}
      <Button size="sm" class="pointer-coarse:min-h-11" disabled={loadsFiles || isTooLong || !isChanged} onclick={save}>Save CSS</Button>
    </div>
  </div>
</div>
