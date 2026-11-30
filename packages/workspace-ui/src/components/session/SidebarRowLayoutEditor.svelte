<script lang="ts">
  import { tick } from "svelte";
  import {
    Bot as ProviderIcon,
    CircleDot as StatusIcon,
    Folder as FolderIcon,
    GitBranch as GitBranchIcon,
    GitPullRequest as GitPullRequestIcon,
    Image as ImageIcon,
    Laptop as LaptopIcon,
    ListTree as ListTreeIcon,
    MoveHorizontal as SpacerIcon,
    Type as TypeIcon,
    User as UserIcon,
  } from "@lucide/svelte";
  import type { Component } from "svelte";
  import { getSettingsContext } from "../../contexts";
  import { Button } from "../ui/button";
  import SettingsSelect from "../settings/SettingsSelect.svelte";
  import SidebarRow from "./SidebarRow.svelte";
  import {
    SIDEBAR_ROW_ITEMS,
    SIDEBAR_ROW_LINES,
    canHideSidebarRowItem,
    dropSidebarRowToken,
    findSidebarRowToken,
    insertSidebarRowSpacer,
    moveSidebarRowToken,
    setSidebarRowSameHeight,
    setSidebarRowTokenForm,
    sidebarRowItemForms,
    sidebarRowLayoutOf,
    sidebarRowTokenOf,
    stepSidebarRowToken,
    storedSidebarRowLayout,
    type SidebarRowItemForm,
    type SidebarRowItemId,
    type SidebarRowLayout,
    type SidebarRowLine,
    type SidebarRowMoveDirection,
    type SidebarRowToken,
  } from "./lib/sidebar-row-layout";
  import { SidebarRowLayoutDrag } from "./lib/sidebar-row-layout-drag.svelte";
  import { sidebarRowPreviews } from "./lib/sidebar-row-preview";

  /**
   * Settings → Appearance → Session rows (docs/plans/sidebar-row-layout.md).
   * A preview of real sidebar rows above the four lanes of the layout. A chip
   * moves by drag, or by the arrow keys while it has focus; every change saves
   * at once to the synced personal setting.
   */
  const settings = getSettingsContext();
  const layout = $derived(sidebarRowLayoutOf(settings.sidebarRowLayout));
  const previews = sidebarRowPreviews(Date.now());

  let lanesEl = $state<HTMLElement | null>(null);
  let announcement = $state("");
  const drag = new SidebarRowLayoutDrag(
    () => lanesEl,
    (key, line, insertion) => commit(dropSidebarRowToken(layout, key, line, insertion), key, line),
  );
  let suppressClick = false;

  const ITEM_ICONS = {
    provider: ProviderIcon,
    title: TypeIcon,
    status: StatusIcon,
    projectIcon: ImageIcon,
    projectName: FolderIcon,
    owner: UserIcon,
    host: LaptopIcon,
    branch: GitBranchIcon,
    pullRequest: GitPullRequestIcon,
    startedSessions: ListTreeIcon,
    spacer: SpacerIcon,
  } satisfies Record<SidebarRowItemId, Component<{ size?: number; class?: string }>>;
  const LINE_LABELS = {
    top: "Top line",
    middle: "Middle line",
    bottom: "Bottom line",
    hidden: "Hidden",
  } satisfies Record<SidebarRowLine, string>;
  const FORM_LABELS = {
    wide: "Icon and name",
    compact: "Icon only",
    truncate: "One line",
    wrap: "Up to two lines",
  } satisfies Record<SidebarRowItemForm, string>;

  const itemLabel = (id: SidebarRowItemId) => SIDEBAR_ROW_ITEMS.find((item) => item.id === id)?.label ?? id;
  const chipLabel = (token: SidebarRowToken) =>
    token.form && token.form !== "wide" && token.form !== "truncate" ? `${itemLabel(token.id)} · ${FORM_LABELS[token.form]}` : itemLabel(token.id);

  function save(next: SidebarRowLayout) {
    settings.setPersonal("sidebarRowLayout", storedSidebarRowLayout(next));
  }

  async function commit(next: SidebarRowLayout, key: string, line: SidebarRowLine) {
    if (next === layout) return;
    save(next);
    const token = findSidebarRowToken(next, key)?.token;
    announcement = token ? `${itemLabel(token.id)} moved to ${LINE_LABELS[line].toLowerCase()}` : `${itemLabel("spacer")} removed`;
    // The chip may now render in another lane: give it its focus back.
    await tick();
    lanesEl?.querySelector<HTMLElement>(`[data-row-chip="${key}"]`)?.focus();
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
      if (next) void commit(next, token.key, findSidebarRowToken(next, token.key)?.line ?? "hidden");
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && canHideSidebarRowItem(token.id)) {
      event.preventDefault();
      void commit(moveSidebarRowToken(layout, token.key, "hidden", Number.POSITIVE_INFINITY), token.key, "hidden");
    }
  }

  function setForm(id: SidebarRowItemId, form: SidebarRowItemForm) {
    const token = sidebarRowTokenOf(layout, id);
    if (token) save(setSidebarRowTokenForm(layout, token.key, form));
  }

  async function addSpacer() {
    const { layout: next, key } = insertSidebarRowSpacer(layout, "top");
    save(next);
    announcement = "Spacer added to the top line";
    await tick();
    lanesEl?.querySelector<HTMLElement>(`[data-row-chip="${key}"]`)?.focus();
  }

  const FORM_ITEMS = ["title", "host", "branch"] as const satisfies readonly SidebarRowItemId[];
  const formOptions = (id: SidebarRowItemId): Array<{ value: SidebarRowItemForm; label: string }> =>
    sidebarRowItemForms(id).map((form) => ({ value: form, label: FORM_LABELS[form] }));
  const heightOptions = [
    { value: "fit", label: "Fit each session" },
    { value: "same", label: "Same height" },
  ] as const;
  const noop = () => {};
</script>

<svelte:window
  onkeydowncapture={(event) => {
    // Escape mid-drag drops nothing and leaves Settings open.
    if (event.key === "Escape" && drag.cancel()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }}
/>

<div class="flex flex-col gap-4">
  <!-- Real rows on sample sessions, inert. Drag its edge to try a narrower
       or wider sidebar: the rows answer their container, as in the sidebar. -->
  <div
    class="@container w-[20rem] min-w-[15rem] max-w-full resize-x overflow-hidden rounded-xl border border-border bg-[color-mix(in_oklch,var(--card)_99%,var(--foreground))] px-3 py-2"
    aria-label="Preview of session rows"
    role="img"
  >
    <div class="flex flex-col gap-[0.1875rem]" inert>
      {#each previews as preview (preview.task.id)}
        <div class="-mx-2 px-2">
          <SidebarRow
            task={preview.task}
            {layout}
            prChip={preview.prChip}
            prChoices={preview.prChoices}
            onPath={preview.isCurrent}
            sessions={preview.sessions}
            isGuest={false}
            nestedSessions={preview.nestedSessions}
            isNestedOpen={false}
            onToggleNested={noop}
            onScreenTabId={null}
            renamingTabId={null}
            isTooltipQuiet
            onSelect={noop}
            onStartRename={noop}
            onRename={noop}
            onRenameCancel={noop}
            onMore={noop}
            canSnooze={false}
            onSnooze={noop}
            onWake={noop}
            onComplete={noop}
            onClose={noop}
            onOpenPr={noop}
            onSelectSession={noop}
            onMoreSession={noop}
            onCloseSession={noop}
          />
        </div>
      {/each}
    </div>
  </div>

  <p id="sidebar-row-layout-help" class="text-[13px] leading-[1.45] text-muted-foreground">
    Drag an item to another line or place. With an item focused, the arrow keys move it, and Delete hides it.
  </p>

  <div bind:this={lanesEl} class="flex flex-col gap-2">
    {#each SIDEBAR_ROW_LINES as line (line)}
      {@const tokens = layout[line]}
      {@const isTarget = drag.target?.line === line}
      <div class="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-3 @max-[30rem]/pane:grid-cols-1 @max-[30rem]/pane:gap-1.5">
        <span id="sidebar-row-lane-{line}" class="pt-1.5 text-workspace-chrome text-muted-foreground">{LINE_LABELS[line]}</span>
        <div
          data-row-lane={line}
          role="list"
          aria-labelledby="sidebar-row-lane-{line}"
          class="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-dashed p-1.5 transition-colors duration-100 {isTarget
            ? 'border-primary bg-[color-mix(in_oklch,var(--primary)_6%,transparent)]'
            : 'border-border'}"
        >
          {#each tokens as token, index (token.key)}
            {@const Icon = ITEM_ICONS[token.id]}
            {@const marksBefore = isTarget && drag.target?.insertion === index}
            {@const marksAfter = isTarget && index === tokens.length - 1 && drag.target?.insertion === tokens.length}
            <div role="listitem" class="flex">
              <button
                type="button"
                data-row-chip={token.key}
                aria-label="{chipLabel(token)}, {LINE_LABELS[line].toLowerCase()}, {index + 1} of {tokens.length}"
                aria-describedby="sidebar-row-layout-help"
                class="relative flex h-7 cursor-grab touch-none items-center gap-1.5 rounded-md border border-border bg-background px-2 text-workspace-chrome text-foreground shadow-xs/5 select-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:cursor-grabbing pointer-coarse:h-9 {drag.draggedKey === token.key
                  ? 'opacity-50'
                  : ''} {marksBefore
                  ? "before:absolute before:inset-y-0.5 before:-left-[0.25rem] before:w-0.5 before:rounded-full before:bg-primary before:content-['']"
                  : ''} {marksAfter
                  ? "after:absolute after:inset-y-0.5 after:-right-[0.25rem] after:w-0.5 after:rounded-full after:bg-primary after:content-['']"
                  : ''}"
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
              >
                <Icon size={14} class="size-3.5 shrink-0 text-muted-foreground" />
                <span class="whitespace-nowrap">{chipLabel(token)}</span>
              </button>
            </div>
          {:else}
            <span class="px-1.5 text-workspace-chrome text-(--solus-text-tertiary) {isTarget ? 'text-primary' : ''}">
              {line === "hidden" ? "Nothing hidden" : "Empty — the line folds away"}
            </span>
          {/each}
        </div>
      </div>
    {/each}
  </div>

  <div class="flex flex-col gap-2">
    {#each FORM_ITEMS as id (id)}
      {@const token = sidebarRowTokenOf(layout, id)}
      {#if token?.form}
        <div class="flex items-center justify-between gap-4">
          <span class="text-workspace-chrome text-foreground">{itemLabel(id)}</span>
          <SettingsSelect
            options={formOptions(id)}
            value={token.form}
            onSelect={(form) => setForm(id, form)}
            ariaLabel="{itemLabel(id)} form"
          />
        </div>
      {/if}
    {/each}
    <div class="flex items-center justify-between gap-4">
      <span class="text-workspace-chrome text-foreground">Row height</span>
      <SettingsSelect
        options={heightOptions}
        value={layout.sameHeight ? "same" : "fit"}
        onSelect={(value) => save(setSidebarRowSameHeight(layout, value === "same"))}
        ariaLabel="Row height"
      />
    </div>
  </div>

  <div>
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={addSpacer}>Add spacer</Button>
  </div>

  <p class="sr-only" aria-live="polite">{announcement}</p>
</div>
