<script lang="ts">
  import {
    Bookmark,
    GripVertical,
    Cpu as ResourcesIcon,
    Bot as AgentsIcon,
    Folder as ProjectIcon,
    Gauge as UsageIcon,
    GitBranch as GitIcon,
    Globe as ViewIcon,
    Laptop as EnvironmentIcon,
    Plug as McpIcon,
    Server as ServersIcon,
    SquareTerminal as OpenInIcon,
    Target as GoalIcon,
    Webhook as WebhooksIcon,
  } from "@lucide/svelte";
  import type { Component } from "svelte";
  import { inPanelOrder } from "./lib/panel-order";
  import { panelReorder } from "./lib/panel-reorder";
  import { panelHiddenItems } from "@solus/client-core/project-panel";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { getAgentContext, getSettingsContext } from "../../contexts";
  import { getClientShellContext } from "../../contexts/app/client-shell.svelte";
  import UsageProviderIcon from "../settings/usage/UsageProviderIcon.svelte";
  import { Button } from "../ui/button";
  import * as Popover from "../ui/popover";
  import { Switch } from "../ui/switch";
  import {
    projectPanelSections,
    isPanelRowVisible,
    withPanelRowShown,
    withPanelSectionShown,
    type PanelMenuAnchor,
    type PanelSection,
    type PanelSectionId,
    type ProjectPanelItemId,
  } from "./lib/panel-items";
  import { PANEL_PRESETS, matchingPanelPreset, panelChoiceRows } from "./lib/panel-presets";
  import { usageProviderChoices } from "./lib/usage-meters";

  interface Props {
    open: boolean;
    anchor: PanelMenuAnchor | null;
    side?: "left" | "bottom";
    align?: "start" | "end";
    focusOnClose?: "input" | "anchor";
    onConfigureServerUrls?: () => void;
    onShowOtherServers?: () => void;
  }
  let { open = $bindable(), anchor, side = "left", align = "start", focusOnClose = "input", onConfigureServerUrls, onShowOtherServers }: Props = $props();

  const menuId = $props.id();
  const settings = getSettingsContext();
  const agent = getAgentContext();
  const availableSections = projectPanelSections(getClientShellContext().supportsNativeSettings);
  const sections = $derived(inPanelOrder(availableSections, settings.projectPanelOrder));
  const hidden = $derived(panelHiddenItems(settings.projectPanelHiddenItems));
  const usageProviders = $derived(usageProviderChoices(agent.agents));
  let selectedSectionId = $state<PanelSectionId>("environment");
  const selectedSection = $derived(sections.find((section) => section.id === selectedSectionId) ?? sections[0]);
  const selectedRows = $derived(panelChoiceRows(selectedSection, usageProviders, settings.projectPanelOrder));
  const selectedPreset = $derived(matchingPanelPreset(hidden, sections.flatMap(rowIdsOf)));
  let columnsElement = $state<HTMLElement | null>(null);

  // Moving Environment can replace the toolbar button while this popover is open.
  const positionAnchor = $derived.by(() => {
    if (!open || focusOnClose === "anchor" || !(anchor instanceof HTMLElement)) return anchor;
    const rect = anchor.getBoundingClientRect();
    return { getBoundingClientRect: () => rect };
  });

  const MENU_WIDTH_REM = 33;
  const openSide = $derived(open && side === "left" && anchor && !hasRoomOnLeft(anchor) ? "bottom" : side);

  const SECTION_ICONS = {
    environment: EnvironmentIcon,
    git: GitIcon,
    resources: ResourcesIcon,
    bookmarks: Bookmark,
    servers: ServersIcon,
    goal: GoalIcon,
    agents: AgentsIcon,
    webhooks: WebhooksIcon,
  } satisfies Record<PanelSectionId, Component>;
  const ROW_ICONS = new Map<ProjectPanelItemId, Component>([
    ["environment.folders", ProjectIcon],
    ["environment.host", EnvironmentIcon],
    ["environment.terminal", OpenInIcon],
    ["environment.view", ViewIcon],
    ["environment.mcp", McpIcon],
    ["environment.usage", UsageIcon],
  ]);

  function hasRoomOnLeft(menuAnchor: PanelMenuAnchor): boolean {
    const remPixels = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    return menuAnchor.getBoundingClientRect().left >= (MENU_WIDTH_REM + 1) * remPixels;
  }

  function rowIdsOf(section: PanelSection): ProjectPanelItemId[] {
    const rows = panelChoiceRows(section, usageProviders);
    return rows.length > 0 ? rows.map((row) => row.id) : [section.id];
  }

  function isSectionOn(section: PanelSection): boolean {
    return rowIdsOf(section).some((id) => isPanelRowVisible(hidden, id));
  }

  function save(next: string[]) {
    settings.setPersonal("projectPanelHiddenItems", next);
  }

  function setSectionShown(section: PanelSection, shown: boolean) {
    save(withPanelSectionShown(hidden, section.id, rowIdsOf(section), shown));
  }

  function selectedSectionButton(): HTMLElement | null {
    return columnsElement?.querySelector(`[data-panel-section-choice="${selectedSection.id}"]`) ?? null;
  }

  function moveFocus(event: KeyboardEvent) {
    if (event.defaultPrevented || !columnsElement || !(event.target instanceof HTMLElement)) return;
    const isInRows = event.target.closest("[data-panel-rows]") !== null;
    if (event.key === "ArrowRight" && !isInRows) {
      const firstRow = columnsElement.querySelector<HTMLElement>("[data-panel-rows] [role=switch]");
      if (!firstRow) return;
      event.preventDefault();
      firstRow.focus();
    } else if (event.key === "ArrowLeft" && isInRows) {
      event.preventDefault();
      selectedSectionButton()?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const targets = [
        ...columnsElement.querySelectorAll<HTMLElement>(isInRows ? "[data-panel-rows] [role=switch]" : "[data-panel-section-choice]"),
      ];
      const current = isInRows
        ? targets.indexOf(event.target.closest("[data-panel-row]")?.querySelector<HTMLElement>("[role=switch]") ?? event.target)
        : sections.indexOf(selectedSection);
      const step = event.key === "ArrowDown" ? 1 : -1;
      event.preventDefault();
      targets[(current + step + targets.length) % targets.length]?.focus();
    }
  }
</script>

<Popover.Root bind:open>
  <Popover.Content
    customAnchor={positionAnchor}
    side={openSide}
    {align}
    sideOffset={6}
    collisionPadding={8}
    aria-label="Choose what the panel shows"
    onInteractOutside={(event) => {
      // The trigger toggles the menu itself; do not close and reopen here.
      if (anchor instanceof HTMLElement && anchor.contains(event.target as Node | null)) event.preventDefault();
    }}
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      selectedSectionButton()?.focus();
    }}
    onCloseAutoFocus={(event) => {
      event.preventDefault();
      if (open) return;
      if (focusOnClose === "anchor" && anchor instanceof HTMLElement) anchor.focus();
      else requestInputFocus();
    }}
    class="menu-surface @container z-[10002] max-h-(--bits-popover-content-available-height) w-[min(33rem,calc(100vw-2rem))] gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome lg:text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0"
  >
    <div class="flex shrink-0 gap-2.5 px-4 pt-4 pb-3" role="group" aria-label="Presets">
      {#each PANEL_PRESETS as preset (preset.id)}
        {@const isSelected = selectedPreset?.id === preset.id}
        <button
          type="button"
          aria-pressed={isSelected}
          title={preset.description}
          onclick={() => save([...preset.hiddenItems])}
          class="group/preset flex min-w-0 flex-1 cursor-pointer flex-col gap-1.5 overflow-hidden rounded-lg p-0.5 text-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span
            aria-hidden="true"
            class="flex aspect-square w-full max-w-20 flex-col self-center gap-1 rounded-[0.5rem] border bg-(--solus-menu-footer-bg) p-2.5 transition-colors {isSelected
              ? 'border-(--solus-accent)'
              : 'border-(--solus-menu-hairline) group-hover/preset:border-[color-mix(in_srgb,var(--solus-text-primary)_24%,transparent)]'}"
          >
            {#each preset.preview as line, index (index)}
              <span
                class="h-0.5 shrink-0 rounded-full {line.startsSection ? 'mt-1' : ''} {line.tone === 'usage'
                  ? 'bg-(--solus-status-complete) opacity-60'
                  : 'bg-(--solus-text-tertiary) opacity-45'}"
                style:width="{line.width}%"
              ></span>
            {/each}
          </span>
          <span class="truncate {isSelected ? 'font-medium text-(--solus-text-primary)' : 'text-(--solus-text-secondary)'}">{preset.label}</span>
        </button>
      {/each}
    </div>

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      use:panelReorder={settings}
      bind:this={columnsElement}
      onkeydown={moveFocus}
      class="flex min-h-0 shrink border-t border-(--solus-menu-hairline) h-[25.5rem] @max-[28rem]:h-auto @max-[28rem]:flex-col @max-[28rem]:overflow-y-auto"
    >
      <div
        role="group"
        aria-label="Sections"
        class="flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto bg-(--solus-menu-footer-bg) p-2 @max-[28rem]:w-full @max-[28rem]:overflow-visible"
      >
        {#each sections as section (section.id)}
          {@const SectionIcon = SECTION_ICONS[section.id]}
          {@const isSelected = section.id === selectedSection.id}
          {@const isOn = isSectionOn(section)}
          <div
            data-panel-drag
            data-panel-item={section.id}
            class="flex min-h-9 shrink-0 cursor-grab items-center gap-1 rounded-lg pr-2.5 pl-1 pointer-coarse:min-h-11 {isSelected
              ? 'bg-(--solus-surface-hover)'
              : 'hover:bg-(--solus-menu-hover-ink)'}"
          >
            <GripVertical size={14} class="panel-grip shrink-0 touch-none text-(--solus-text-tertiary)" aria-hidden="true" />
            <button
              type="button"
              data-panel-section-choice={section.id}
              aria-current={isSelected ? "true" : undefined}
              aria-keyshortcuts="Space Alt+ArrowUp Alt+ArrowDown"
              onclick={() => (selectedSectionId = section.id)}
              onfocus={(event) => { if (event.currentTarget.matches(":focus-visible")) selectedSectionId = section.id; }}
              onkeydown={(event) => {
                if (event.key !== " ") return;
                event.preventDefault();
                setSectionShown(section, !isOn);
              }}
              class="flex min-w-0 flex-1 cursor-grab items-center gap-2 self-stretch overflow-hidden rounded-lg text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring {isOn
                ? 'text-(--solus-text-primary)'
                : 'text-(--solus-text-tertiary)'}"
            >
              <SectionIcon class="size-4 shrink-0" />
              <span class="truncate {isSelected ? 'font-medium' : ''}">{section.label}</span>
            </button>
            <Switch
              size="sm"
              tabindex={-1}
              aria-label="Show {section.label}"
              bind:checked={() => isOn, (shown) => setSectionShown(section, shown)}
            />
          </div>
        {/each}
      </div>

      <div
        data-panel-rows
        role="group"
        aria-label="{selectedSection.label} rows"
        class="flex min-w-0 flex-1 flex-col overflow-y-auto p-2 @max-[28rem]:flex-none @max-[28rem]:overflow-visible @max-[28rem]:border-t @max-[28rem]:border-(--solus-menu-hairline)"
      >
        {#each selectedRows as row (row.id)}
          {@const RowIcon = ROW_ICONS.get(row.id)}
          <div
            data-panel-row
            data-panel-item={row.id}
            data-panel-drag
            class="flex shrink-0 cursor-grab items-center gap-1 rounded-lg pr-2.5 pl-1 hover:bg-(--solus-menu-hover-ink)"
          >
            <GripVertical size={14} class="panel-grip shrink-0 touch-none text-(--solus-text-tertiary)" aria-hidden="true" />
            <label
              for="{menuId}-{row.id}"
              class="flex min-h-[2.125rem] min-w-0 flex-1 cursor-grab items-center gap-2 overflow-hidden rounded-lg pr-1 text-(--solus-text-primary) pointer-coarse:min-h-11"
            >
              {#if row.provider}
                <span class="flex size-4 shrink-0 items-center justify-center"><UsageProviderIcon provider={row.provider} size={14} /></span>
              {:else if RowIcon}
                <RowIcon class="size-4 shrink-0 text-(--solus-text-secondary)" />
              {/if}
              <span class="min-w-0 flex-1 truncate">{row.label}{row.provider ? " usage" : ""}</span>
            </label>
            <Switch
              id="{menuId}-{row.id}"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              size="sm"
              aria-label={row.provider ? `Show ${row.label} usage` : `Show ${row.label}`}
              bind:checked={() => isPanelRowVisible(hidden, row.id), (shown) => save(withPanelRowShown(hidden, row.id, shown))}
            />
          </div>
        {:else}
          <p class="m-0 px-2.5 py-2 text-pretty text-(--solus-text-tertiary)">
            {selectedSection.label} has no separate rows. Use the switch beside its name to show or hide it.
          </p>
        {/each}
      </div>
    </div>

    {#if onConfigureServerUrls || onShowOtherServers}
      <div class="flex shrink-0 flex-wrap items-center gap-1 border-t border-(--solus-menu-hairline) px-2 py-1.5">
        {#if onConfigureServerUrls}
          <Button
            variant="ghost"
            size="sm"
            class="font-normal text-(--solus-text-secondary) pointer-coarse:min-h-11"
            onclick={() => {
              open = false;
              onConfigureServerUrls();
            }}
          >
            Server URLs…
          </Button>
        {/if}
        {#if onShowOtherServers}
          <Button
            variant="ghost"
            size="sm"
            class="font-normal text-(--solus-text-secondary) pointer-coarse:min-h-11"
            onclick={() => {
              open = false;
              onShowOtherServers();
            }}
          >
            Servers in other checkouts
          </Button>
        {/if}
      </div>
    {/if}
  </Popover.Content>
</Popover.Root>
