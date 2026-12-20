<script lang="ts">
  import { ChevronDown, ChevronUp } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { tick } from "svelte";
  import type { ColorThemeAppearance, ColorThemeId } from "@solus/contracts/settings";
  import { COLOR_THEMES, colorThemeUse, themeSwatch } from "./lib/theme-preview";

  interface Props {
    searching: boolean;
    value: Readonly<Record<ColorThemeAppearance, ColorThemeId>>;
    onSelect: (value: Record<ColorThemeAppearance, ColorThemeId>, appearance?: ColorThemeAppearance) => void;
  }

  let { value, onSelect, searching }: Props = $props();

  const gridId = $props.id();
  const collapsedCount = 3;
  let grid: HTMLDivElement;
  let expanded = $state(false);
  const visibleThemes = $derived.by(() => {
    if (expanded || searching) return COLOR_THEMES;
    const visible = new Set([value.light, value.dark]);
    for (const theme of COLOR_THEMES) {
      if (visible.size >= collapsedCount) break;
      visible.add(theme.id);
    }
    return COLOR_THEMES.filter((theme) => visible.has(theme.id));
  });

  async function toggleThemes() {
    expanded = !expanded;
    if (!expanded) {
      await tick();
      grid.scrollIntoView({ block: "nearest" });
    }
  }

  const APPEARANCES: ReadonlyArray<ColorThemeAppearance> = ["light", "dark"];
</script>

<div
  bind:this={grid}
  id={gridId}
  aria-label="Color themes"
  class="grid w-full scroll-mt-20 grid-cols-[repeat(auto-fit,minmax(clamp(30%,13rem,100%),1fr))] gap-4"
  role="group"
>
  {#each visibleThemes as theme (theme.id)}
    {@const usedForBoth = value.light === theme.id && value.dark === theme.id}
    {@const inUse = value.light === theme.id || value.dark === theme.id}
    <div
      class="relative flex flex-col items-center gap-3 rounded-xl border px-3 pt-4 pb-3 transition-colors {inUse
        ? 'border-transparent bg-accent/30 shadow-[inset_0_0_0_1px_var(--ring)]'
        : 'border-border/70 bg-card/60 hover:bg-accent/10'}"
    >
      <button
        type="button"
        aria-label="Use {theme.label} in light and dark mode"
        aria-pressed={usedForBoth}
        onclick={() => onSelect({ light: theme.id, dark: theme.id })}
        class="absolute inset-0 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      ></button>
      <span class="pointer-events-none relative flex items-center gap-2.5">
        {#each APPEARANCES as appearance (appearance)}
          {@const chosen = value[appearance] === theme.id}
          <button
            type="button"
            aria-label="Use {theme.label} in {appearance} mode"
            aria-pressed={chosen}
            title="{appearance === 'light' ? 'Light' : 'Dark'} mode"
            onclick={() => onSelect({ ...value, [appearance]: theme.id }, appearance)}
            class="pointer-events-auto relative flex size-11 cursor-pointer items-center justify-center rounded-full outline-none ring-offset-2 ring-offset-card transition-shadow focus-visible:ring-2 focus-visible:ring-ring {chosen
              ? 'ring-2 ring-(--solus-accent)'
              : 'ring-1 ring-border hover:ring-(--solus-text-tertiary)'}"
          >
            <span
              aria-hidden="true"
              class="block size-full rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]"
              style:background={themeSwatch(theme[appearance])}
            ></span>
          </button>
        {/each}
      </span>
      <span class="pointer-events-none relative flex flex-col items-center gap-0.5">
        <span class="text-sm font-medium {inUse ? 'text-foreground' : 'text-muted-foreground'}">{theme.label}</span>
        <span class="text-xs text-muted-foreground">{colorThemeUse(theme.id, value)}</span>
      </span>
    </div>
  {/each}
</div>

{#if !searching && COLOR_THEMES.length > collapsedCount}
  <div class="mt-2 flex justify-center">
    <Button
      variant="ghost"
      size="sm"
      class="text-muted-foreground pointer-coarse:min-h-11"
      aria-controls={gridId}
      aria-expanded={expanded}
      onclick={toggleThemes}
    >
      {#if expanded}
        Show less <ChevronUp aria-hidden="true" />
      {:else}
        Show more <ChevronDown aria-hidden="true" />
      {/if}
    </Button>
  </div>
{/if}
