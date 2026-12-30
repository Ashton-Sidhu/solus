<script lang="ts">
  import { onDestroy } from "svelte";
  import { THEME_CSS_MAX_LENGTH, themeCssLoadsFiles } from "@solus/contracts/theme-css";
  import { getSettingsContext } from "../../contexts";
  import { applyThemeCss } from "../../contexts/app/theme-css";
  import SavedTextField from "../code-editor/SavedTextField.svelte";
  import { unsavedText } from "../code-editor/lib/unsaved-drafts.svelte";
  import { Button } from "../ui/button";
  import { themeCssCompletion } from "./lib/theme-css-completion";
  import { savedOrProblem } from "./lib/unsaved-settings";

  const DRAFT_KEY = "settings/theme-css";
  const settings = getSettingsContext();
  let root = $state<HTMLDivElement>();
  let field = $state<ReturnType<typeof SavedTextField> | null>(null);

  onDestroy(() => applyThemeCss(settings.themeCss));

  export function focus(): void {
    root?.scrollIntoView({ block: "center" });
    field?.focus();
  }

  function clear() {
    unsavedText.drop(DRAFT_KEY);
    settings.setPersonal("themeCss", "");
    applyThemeCss("");
    field?.focus();
  }
</script>

<div bind:this={root} class="space-y-2">
  <SavedTextField
    bind:this={field}
    draftKey={DRAFT_KEY}
    label="Custom CSS"
    language="css"
    value={settings.themeCss}
    onSave={(css) => savedOrProblem(settings.setPersonal("themeCss", css))}
    onDraft={(css) => { if (!themeCssLoadsFiles(css)) applyThemeCss(css); }}
    validate={(css) => themeCssLoadsFiles(css) ? "Theme CSS cannot load files: no @import, no image-set(), and url() only with data: or #id." : null}
    maxLength={THEME_CSS_MAX_LENGTH}
    complete={themeCssCompletion}
    placeholder="Type --solus- for a color token, or [ for a stable selector"
  />
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="min-w-52 flex-1 text-pretty text-[13px] text-muted-foreground">The preview shows as you type.</p>
    {#if settings.themeCss}
      <Button size="sm" variant="destructive" class="pointer-coarse:min-h-11" onclick={clear}>Clear</Button>
    {/if}
  </div>
</div>
