<script lang="ts">
  import {
    MAX_SYNTAX_THEME_BYTES,
    parseVSCodeSyntaxTheme,
    syntaxThemeSetting,
    type SyntaxAppearance,
  } from "@solus/contracts/syntax-theme";
  import { getSettingsContext } from "../../contexts";
  import { Button } from "../ui/button";

  let { appearance }: { appearance: SyntaxAppearance } = $props();
  const settings = getSettingsContext();
  const key = $derived(syntaxThemeSetting(appearance));
  const palette = $derived(settings[key]);
  const label = $derived(appearance === "dark" ? "Dark syntax theme" : "Light syntax theme");
  let picker: HTMLInputElement;
  let error = $state("");
  let isReading = $state(false);

  async function importTheme(event: Event & { currentTarget: HTMLInputElement }) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const { accountKey, homeHostId } = settings.personal;
    error = "";
    isReading = true;
    try {
      if (file.size > MAX_SYNTAX_THEME_BYTES) throw new Error("The theme file is too large.");
      const palette = parseVSCodeSyntaxTheme(await file.text(), file.name);
      if (settings.personal.accountKey !== accountKey || settings.personal.homeHostId !== homeHostId) return;
      if (!settings.setPersonal(key, palette)) {
        throw new Error("Could not save the theme.");
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not read the theme.";
    } finally {
      isReading = false;
    }
  }
</script>

<div class="flex flex-wrap items-center justify-between gap-2 py-2">
  <div class="min-w-0">
    <div class="text-workspace-chrome font-medium">{label}</div>
    <div class="truncate text-xs text-muted-foreground">{palette?.name ?? "Default"}</div>
  </div>
  <div class="flex items-center gap-2">
    <input bind:this={picker} type="file" accept=".json,.jsonc" hidden onchange={importTheme} />
    {#if palette}
      <Button
        variant="ghost"
        size="sm"
        disabled={isReading}
        aria-label="Reset {label}"
        onclick={() => { error = ""; settings.setPersonal(key, null); }}
      >Reset</Button>
    {/if}
    <Button
      variant="outline"
      size="sm"
      disabled={isReading}
      aria-label="Import {label}"
      onclick={() => picker.click()}
    >{isReading ? "Reading…" : "Import…"}</Button>
  </div>
  {#if error}<p role="alert" class="w-full text-xs text-destructive">{error}</p>{/if}
</div>
