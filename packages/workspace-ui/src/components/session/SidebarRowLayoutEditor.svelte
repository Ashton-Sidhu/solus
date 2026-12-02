<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import {
    Bot as ProviderIcon,
    CircleDot as StatusIcon,
    Folder as FolderIcon,
    GitBranch as GitBranchIcon,
    GitPullRequest as GitPullRequestIcon,
    Image as ImageIcon,
    Laptop as LaptopIcon,
    ListTree as ListTreeIcon,
    Moon as NightIcon,
    MoveHorizontal as SpacerIcon,
    Plus as PlusIcon,
    Shuffle as ShuffleIcon,
    Sun as DayIcon,
    Sunrise as DawnIcon,
    Sunset as DuskIcon,
    Type as TypeIcon,
    User as UserIcon,
  } from "@lucide/svelte";
  import type { Component } from "svelte";
  import { getSettingsContext } from "../../contexts";
  import { chosenSkyScene, type SkyScene } from "../../lib/sky-scene";
  import { Button } from "../ui/button";
  import SidebarPreview from "./SidebarPreview.svelte";
  import SidebarRowLayoutChip from "./SidebarRowLayoutChip.svelte";
  import SidebarRowHeightChoice from "./SidebarRowHeightChoice.svelte";
  import SidebarRowSpacingChoice from "./SidebarRowSpacingChoice.svelte";
  import SidebarRowHoverChoices from "./SidebarRowHoverChoices.svelte";
  import {
    MAX_SIDEBAR_ROW_LINES,
    SIDEBAR_ROW_ITEMS,
    canHideSidebarRowItem,
    dropSidebarRowToken,
    findSidebarRowToken,
    insertSidebarRowSpacer,
    moveSidebarRowToken,
    setSidebarRowCompact,
    setSidebarRowLineCount,
    setSidebarRowSameHeight,
    setSidebarRowTokenForm,
    sidebarRowItemForms,
    sidebarRowLaneTokens,
    sidebarRowLanes,
    sidebarRowLayoutOf,
    stepSidebarRowToken,
    storedSidebarRowLayout,
    type SidebarRowItemForm,
    type SidebarRowItemId,
    type SidebarRowLane,
    type SidebarRowLayout,
    type SidebarRowMoveDirection,
    type SidebarRowToken,
  } from "./lib/sidebar-row-layout";
  import { SidebarRowLayoutDrag } from "./lib/sidebar-row-layout-drag.svelte";
  import { sidebarRowPreviews } from "./lib/sidebar-row-preview";

  /**
   * The Session rows dialog's two floating cards (docs/plans/sidebar-row-layout.md):
   * on the left, a copy of the sidebar with real rows on sample sessions; on
   * the right, a lane for each line of the row and one for the hidden items,
   * then Row height, Row spacing, the hover actions, and the tooltip. A chip moves by drag, or by the arrow keys while it has
   * focus; every change saves at once to the synced personal setting.
   * `header` is the dialog's title and close button, `footer` its actions.
   */
  let { header, footer }: { header: Snippet; footer: Snippet } = $props();

  const settings = getSettingsContext();
  const layout = $derived(sidebarRowLayoutOf(settings.sidebarRowLayout));

  // The preview's own choices: what the samples look like, never saved.
  const now = Date.now();
  let isSeveralHosts = $state(false);
  let seed = $state(0);
  // Opens on the sky the sidebar shows now; trying another one here changes
  // only the preview (Sidebar sky, below in Appearance, is the setting).
  let skyScene = $state<SkyScene>(chosenSkyScene(settings.skySceneChoice, new Date()));
  const SKY_CHOICES = [
    { scene: "dawn", label: "Dawn", icon: DawnIcon },
    { scene: "day", label: "Day", icon: DayIcon },
    { scene: "dusk", label: "Dusk", icon: DuskIcon },
    { scene: "night", label: "Night", icon: NightIcon },
  ] as const satisfies ReadonlyArray<{ scene: SkyScene; label: string; icon: Component<{ size?: number }> }>;
  const previews = $derived(sidebarRowPreviews(now, { severalHosts: isSeveralHosts, seed }));

  let lanesEl = $state<HTMLElement | null>(null);
  let linesEl = $state<HTMLElement | null>(null);
  let announcement = $state("");
  const drag = new SidebarRowLayoutDrag(
    () => lanesEl,
    (key, lane, insertion) => commit(dropSidebarRowToken(layout, key, lane, insertion), key, lane),
  );
  // While a chip is dragged, the preview shows the row as the drop would leave it.
  const previewLayout = $derived(
    drag.draggedKey && drag.target
      ? dropSidebarRowToken(layout, drag.draggedKey, drag.target.lane, drag.target.insertion)
      : layout,
  );
  let suppressClick = false;

  const ITEM_ICONS = {
    title: TypeIcon,
    status: StatusIcon,
    projectIcon: ImageIcon,
    projectName: FolderIcon,
    owner: UserIcon,
    host: LaptopIcon,
    branch: GitBranchIcon,
    pullRequest: GitPullRequestIcon,
    startedSessions: ListTreeIcon,
    provider: ProviderIcon,
    spacer: SpacerIcon,
  } satisfies Record<SidebarRowItemId, Component<{ size?: number; class?: string }>>;
  const FORM_LABELS = {
    wide: "Icon and name",
    full: "Icon and name",
    compact: "Icon only",
    truncate: "One line",
    wrap: "Up to two lines",
  } satisfies Record<SidebarRowItemForm, string>;
  // The host's default form drops its name in a narrow sidebar; full keeps it.
  const formLabel = (id: SidebarRowItemId, form: SidebarRowItemForm) => (id === "host" && form === "wide" ? "Auto" : FORM_LABELS[form]);
  const LINE_COUNTS = Array.from({ length: MAX_SIDEBAR_ROW_LINES }, (_, index) => index + 1);

  const laneLabel = (lane: SidebarRowLane) => (lane === "hidden" ? "Hidden" : `Line ${lane + 1}`);
  const itemLabel = (id: SidebarRowItemId) => SIDEBAR_ROW_ITEMS.find((item) => item.id === id)?.label ?? id;
  const formOptions = (id: SidebarRowItemId): Array<{ value: SidebarRowItemForm; label: string }> =>
    sidebarRowItemForms(id).map((form) => ({ value: form, label: formLabel(id, form) }));

  function save(next: SidebarRowLayout) {
    settings.setPersonal("sidebarRowLayout", storedSidebarRowLayout(next));
  }

  async function focusChip(key: string) {
    await tick();
    lanesEl?.querySelector<HTMLElement>(`[data-row-chip="${key}"] [data-row-chip-handle]`)?.focus();
  }

  async function commit(next: SidebarRowLayout, key: string, lane: SidebarRowLane) {
    if (next === layout) return;
    save(next);
    const token = findSidebarRowToken(next, key)?.token;
    announcement = token ? `${itemLabel(token.id)} moved to ${laneLabel(lane).toLowerCase()}` : `${itemLabel("spacer")} removed`;
    // The chip may now render in another lane: give it its focus back.
    await focusChip(key);
  }

  function directionOf(key: string): SidebarRowMoveDirection | null {
    switch (key) {
      case "ArrowLeft": return "left";
      case "ArrowRight": return "right";
      case "ArrowUp": return "up";
      case "ArrowDown": return "down";
      default: return null;
    }
  }

  function onChipKeydown(event: KeyboardEvent, token: SidebarRowToken) {
    if (event.key === "Escape" && drag.cancel()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const direction = directionOf(event.key);
    if (direction) {
      event.preventDefault();
      const next = stepSidebarRowToken(layout, token.key, direction);
      if (next) void commit(next, token.key, findSidebarRowToken(next, token.key)?.lane ?? "hidden");
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && canHideSidebarRowItem(token.id)) {
      event.preventDefault();
      void commit(moveSidebarRowToken(layout, token.key, "hidden", Number.POSITIVE_INFINITY), token.key, "hidden");
    }
  }

  async function addSpacer() {
    const { layout: next, key } = insertSidebarRowSpacer(layout, 0);
    save(next);
    announcement = "Spacer added to line 1";
    await focusChip(key);
  }

  function setLineCount(count: number) {
    if (count === layout.lines.length) return;
    save(setSidebarRowLineCount(layout, count));
    announcement = count === 1 ? "The row has one line" : `The row has ${count} lines`;
  }

  // The Lines radio group: the arrow keys step the count and keep focus on it.
  async function onLinesKeydown(event: KeyboardEvent) {
    const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const count = Math.max(1, Math.min(MAX_SIDEBAR_ROW_LINES, layout.lines.length + step));
    setLineCount(count);
    await tick();
    linesEl?.querySelector<HTMLElement>(`[data-line-count="${count}"]`)?.focus();
  }

  function randomize() {
    seed = 1 + Math.floor(Math.random() * 2 ** 31);
  }

</script>

<svelte:window
  onkeydowncapture={(event) => {
    // Escape mid-drag drops nothing and leaves the dialog open.
    if (event.key === "Escape" && drag.cancel()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }}
/>

<div class="flex min-h-0 flex-1 gap-4 @max-[52rem]:flex-col @max-[52rem]:overflow-y-auto">
  <!-- The preview: a floating copy of the sidebar, with the controls for its
       samples above it. -->
  <section class="flex w-[clamp(22rem,34%,32rem)] shrink-0 flex-col gap-3 @max-[52rem]:h-[36rem] @max-[52rem]:w-full" aria-label="Preview">
    <div class="flex items-center justify-between gap-2.5 pt-1.5 pr-1 pl-2.5">
      <span class="text-[13px] leading-[1.125rem] font-medium text-(--solus-text-tertiary)">Preview</span>
      <div class="flex items-center gap-1.5">
        <div class="flex rounded-[0.625rem] bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] p-[3px]" role="group" aria-label="Sky in the preview">
          {#each SKY_CHOICES as choice (choice.scene)}
            {@const Icon = choice.icon}
            <button
              type="button"
              aria-pressed={skyScene === choice.scene}
              aria-label="{choice.label} sky"
              title={choice.label}
              class="flex h-[1.625rem] w-7 cursor-pointer items-center justify-center rounded-[0.4375rem] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring pointer-coarse:h-9 pointer-coarse:w-9 {skyScene === choice.scene
                ? 'bg-background text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_12%,transparent),0_1px_2px_color-mix(in_oklch,var(--foreground)_8%,transparent)]'
                : 'text-(--solus-text-tertiary) hover:text-foreground'}"
              onclick={() => (skyScene = choice.scene)}
            >
              <Icon size={14} />
            </button>
          {/each}
        </div>
        <div class="flex rounded-[0.625rem] bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] p-[3px]" role="group" aria-label="Sample hosts">
          {#each [false, true] as several (several)}
            <button
              type="button"
              aria-pressed={isSeveralHosts === several}
              aria-label={several ? "Several hosts" : "One host"}
              class="cursor-pointer rounded-[0.4375rem] px-2.5 py-1 text-[13px] leading-[1.125rem] font-medium transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring pointer-coarse:py-2 {isSeveralHosts === several
                ? 'bg-background text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_12%,transparent),0_1px_2px_color-mix(in_oklch,var(--foreground)_8%,transparent)]'
                : 'text-(--solus-text-tertiary) hover:text-foreground'}"
              onclick={() => (isSeveralHosts = several)}
            >
              {several ? "Several" : "One host"}
            </button>
          {/each}
        </div>
        <Button variant="ghost" size="icon-sm" class="text-(--solus-text-secondary) pointer-coarse:tap-area" aria-label="Randomize the samples" title="Randomize the samples" onclick={randomize}>
          <ShuffleIcon size={15} aria-hidden="true" />
        </Button>
      </div>
    </div>
    <SidebarPreview layout={previewLayout} {previews} scene={skyScene} />
  </section>

  <!-- The editor, on its own floating card. -->
  <div class="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[1.125rem] bg-(--solus-popover-bg) shadow-[0_0_0_1px_color-mix(in_oklch,var(--foreground)_8%,transparent),0_12px_32px_color-mix(in_oklch,var(--foreground)_12%,transparent)] @max-[52rem]:shrink-0 @max-[52rem]:overflow-visible">
  <div class="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto pt-9 pr-9 pb-9 pl-10 @max-[76rem]:gap-6 @max-[76rem]:pt-7 @max-[76rem]:pr-7 @max-[76rem]:pb-7 @max-[76rem]:pl-8 @max-[52rem]:overflow-visible">
    {@render header()}

    <section class="flex flex-col gap-3" aria-labelledby="sidebar-row-layout-title">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-baseline gap-2">
          <h3 id="sidebar-row-layout-title" class="text-workspace-chrome font-semibold text-foreground">Layout</h3>
          <span class="text-[13px] leading-[1.125rem] text-(--solus-text-tertiary)">Drag items between lines</span>
        </div>
        <div class="flex items-center gap-2.5">
          <span id="sidebar-row-lines-label" class="text-[13px] leading-[1.125rem] text-(--solus-text-tertiary)">Lines</span>
          <div
            bind:this={linesEl}
            role="radiogroup"
            aria-labelledby="sidebar-row-lines-label"
            tabindex="-1"
            class="flex rounded-[0.625rem] bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] p-[3px]"
            onkeydown={onLinesKeydown}
          >
            {#each LINE_COUNTS as count (count)}
              {@const isChosen = layout.lines.length === count}
              <button
                type="button"
                role="radio"
                aria-checked={isChosen}
                aria-label={count === 1 ? "One line" : `${count} lines`}
                tabindex={isChosen ? 0 : -1}
                data-line-count={count}
                class="w-[1.875rem] cursor-pointer rounded-[0.4375rem] py-1 text-[13px] leading-[1.125rem] tabular-nums transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring pointer-coarse:w-10 pointer-coarse:py-2 {isChosen
                  ? 'bg-background font-semibold text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_12%,transparent),0_1px_2px_color-mix(in_oklch,var(--foreground)_8%,transparent)]'
                  : 'font-medium text-(--solus-text-tertiary) hover:text-foreground'}"
                onclick={() => setLineCount(count)}
              >
                {count}
              </button>
            {/each}
          </div>
          <Button variant="outline" size="sm" class="gap-1.5 text-[13px] text-(--solus-text-secondary) pointer-coarse:min-h-11" onclick={addSpacer}>
            <PlusIcon size={14} aria-hidden="true" />
            Spacer
          </Button>
        </div>
      </div>

      <div bind:this={lanesEl} class="flex flex-col gap-2">
        {#each sidebarRowLanes(layout) as lane (lane)}
          {@const tokens = sidebarRowLaneTokens(layout, lane)}
          {@const isTarget = drag.target?.lane === lane}
          <div
            class="flex items-start gap-3 rounded-xl border p-2 transition-colors duration-100 @max-[30rem]:flex-col @max-[30rem]:gap-1.5 {isTarget
              ? 'border-primary bg-[color-mix(in_oklch,var(--primary)_6%,transparent)]'
              : lane === 'hidden'
                ? 'border-dashed border-[color-mix(in_oklch,var(--foreground)_20%,transparent)]'
                : 'border-border bg-[color-mix(in_oklch,var(--foreground)_2%,transparent)]'}"
          >
            <span
              id="sidebar-row-lane-{lane}"
              class="w-14 shrink-0 pt-[0.4375rem] pl-1.5 text-[13px] leading-[1.125rem] font-medium text-(--solus-text-tertiary) pointer-coarse:pt-2.5"
            >
              {laneLabel(lane)}
            </span>
            <div
              data-row-lane={lane}
              role="list"
              aria-labelledby="sidebar-row-lane-{lane}"
              class="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-1.5 pointer-coarse:min-h-10"
            >
              {#each tokens as token, index (token.key)}
                <SidebarRowLayoutChip
                  {token}
                  label={itemLabel(token.id)}
                  ariaLabel="{itemLabel(token.id)}, {laneLabel(lane).toLowerCase()}, {index + 1} of {tokens.length}"
                  icon={ITEM_ICONS[token.id]}
                  forms={formOptions(token.id)}
                  isHidden={lane === "hidden"}
                  isDragged={drag.draggedKey === token.key}
                  marksBefore={isTarget && drag.target?.insertion === index}
                  marksAfter={isTarget && index === tokens.length - 1 && drag.target?.insertion === tokens.length}
                  onForm={(form) => save(setSidebarRowTokenForm(layout, token.key, form))}
                  onpointerdown={(event) => drag.down(event, token.key)}
                  onpointermove={(event) => drag.move(event)}
                  onpointerup={(event) => {
                    suppressClick = drag.up(event);
                  }}
                  onpointercancel={() => drag.cancel()}
                  onclick={(event) => {
                    if (suppressClick) event.preventDefault();
                    suppressClick = false;
                  }}
                  onkeydown={(event) => onChipKeydown(event, token)}
                />
              {:else}
                <span class="px-1.5 text-[13px] leading-[1.125rem] {isTarget ? 'text-primary' : 'text-(--solus-text-tertiary)'}">
                  {lane === "hidden" ? "Nothing hidden" : "Empty — the line folds away"}
                </span>
              {/each}
            </div>
          </div>
        {/each}
      </div>
      <p class="text-[13px] leading-[1.1875rem] text-(--solus-text-tertiary)">
        Hide Status and time to drop the time. The status mark stays at the end of the top line.
      </p>
      <p id="sidebar-row-layout-keys" class="sr-only">With an item focused, the arrow keys move it, and Delete hides it.</p>
    </section>

    <SidebarRowHeightChoice sameHeight={layout.sameHeight} onChange={(sameHeight) => save(setSidebarRowSameHeight(layout, sameHeight))} />

    <SidebarRowSpacingChoice compact={layout.compact} onChange={(compact) => save(setSidebarRowCompact(layout, compact))} />

    <SidebarRowHoverChoices />

    <p class="sr-only" aria-live="polite">{announcement}</p>
  </div>
  {@render footer()}
  </div>
</div>
