<script lang="ts">
  import { ChevronDown, ChevronUp, Moon, Sun } from "@lucide/svelte";
  import { onMount, tick } from "svelte";
  import { on } from "svelte/events";
  import type { ColorThemeAppearance, ColorThemeId } from "@solus/contracts/settings";
  import { Button } from "../ui/button";
  import CopyButton from "../ui/CopyButton.svelte";
  import * as Tooltip from "../ui/tooltip";
  import { COLOR_THEMES, themeOrb, themePaletteCss } from "./lib/theme-preview";

  interface Props {
    searching: boolean;
    value: Readonly<Record<ColorThemeAppearance, ColorThemeId>>;
    onSelect: (value: Record<ColorThemeAppearance, ColorThemeId>, appearance?: ColorThemeAppearance) => void;
  }

  let { value, onSelect, searching }: Props = $props();

  const gridId = $props.id();
  const collapsedCount = 6;
  let grid: HTMLDivElement;
  let scrolling = $state(false);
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

  onMount(() => {
    const panel = grid.closest('[role="tabpanel"]');
    if (!panel) return;

    // Chromium can keep a tile hovered as it scrolls away from the pointer.
    let idle: ReturnType<typeof setTimeout>;
    const off = on(panel, "scroll", () => {
      scrolling = true;
      clearTimeout(idle);
      idle = setTimeout(() => (scrolling = false), 120);
    });
    return () => {
      off();
      clearTimeout(idle);
    };
  });

  export function focus(): void {
    grid.scrollIntoView({ block: "center" });
    const chosen = grid.querySelector<HTMLElement>('[aria-pressed="true"]') ?? grid.querySelector("button");
    chosen?.focus({ preventScroll: true });
  }

  async function toggleThemes() {
    expanded = !expanded;
    if (!expanded) {
      await tick();
      grid.scrollIntoView({ block: "nearest" });
    }
  }

  const APPEARANCES = ["light", "dark"] as const;
</script>

<div
  bind:this={grid}
  id={gridId}
  aria-label="Color themes"
  class="grid w-full scroll-mt-20 grid-cols-[repeat(auto-fit,minmax(clamp(30%,11rem,100%),1fr))] gap-2"
  role="group"
>
  {#each visibleThemes as theme (theme.id)}
    <div class="relative flex flex-col gap-1.5 rounded-xl border border-border/70 bg-card/60 px-3 pt-3 pb-2">
      <Tooltip.Root disabled={scrolling}>
        <Tooltip.Trigger
          type="button"
          aria-label="Use {theme.label} for both modes"
          aria-pressed={value.light === theme.id && value.dark === theme.id}
          onclick={() => onSelect({ light: theme.id, dark: theme.id })}
          class="absolute inset-0 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring {scrolling ? '' : 'hover:bg-muted/50'}"
        />
        <Tooltip.Content value="Use for both light and dark" />
      </Tooltip.Root>
      <div class="pointer-events-none relative flex justify-center gap-2.5">
        {#each APPEARANCES as appearance (appearance)}
          {@const chosen = value[appearance] === theme.id}
          {@const Icon = appearance === "light" ? Sun : Moon}
          <Tooltip.Root disabled={scrolling}>
            <Tooltip.Trigger
              type="button"
              aria-label="Use {theme.label} for {appearance} mode"
              aria-pressed={chosen}
              onclick={() => onSelect({ ...value, [appearance]: theme.id }, appearance)}
              class="pointer-events-auto relative aspect-square w-16.5 min-w-0 cursor-pointer rounded-full p-1.5 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring {chosen
                ? 'inset-ring-2 inset-ring-primary'
                : scrolling ? '' : 'hover:inset-ring hover:inset-ring-border'}"
            >
              <span
                aria-hidden="true"
                class="relative block size-full overflow-hidden rounded-full border-2 border-card shadow-sm"
              >
                <span
                  class="absolute inset-0 rounded-full {theme[appearance].textured ? '' : 'scale-110 blur-[3px]'}"
                  style:background={themeOrb(theme[appearance], appearance)}
                ></span>
              </span>
              {#if chosen}
                <span class="absolute right-0.5 bottom-0.5 grid size-5 place-items-center rounded-full border border-border/60 bg-card text-foreground shadow-sm">
                  <Icon aria-hidden="true" class="size-3" />
                </span>
              {/if}
            </Tooltip.Trigger>
            <Tooltip.Content value={`Use for ${appearance} mode`} />
          </Tooltip.Root>
        {/each}
      </div>
      <div class="pointer-events-none relative flex items-center justify-between gap-1">
        <span class="truncate text-sm font-medium text-foreground">{theme.label}</span>
        <div class="pointer-events-auto -mr-1 flex">
          <CopyButton
            iconOnly
            refocusInput={false}
            title="Copy {theme.label} palette as CSS"
            getText={() => themePaletteCss(theme)}
          />
        </div>
      </div>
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
