<script lang="ts">
  import { DEFAULT_PERSONAL_SETTINGS } from "@solus/contracts/settings";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { getAgentContext, getSettingsContext } from "../../contexts";
  import { getClientShellContext } from "../../contexts/app/client-shell.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import {
    projectPanelSections,
    isDefaultPanelHiddenItems,
    isPanelItemShown,
    shownRowCount,
    usageProviderItemId,
    withPanelItemShown,
    type PanelMenuAnchor,
    type ProjectPanelItemId,
  } from "./lib/panel-items";
  import { usageProviderChoices } from "./lib/usage-meters";

  /** The choice of what the project panel shows: the panel's own menu and the
   *  Settings row open this one. A change applies at once. */
  interface Props {
    open: boolean;
    /** An element, or a point (a right-click) the menu opens at. */
    anchor: PanelMenuAnchor | null;
    side?: "left" | "bottom";
    align?: "start" | "end";
    /** Where focus goes on close: the prompt from the panel, the trigger from Settings. */
    focusOnClose?: "input" | "anchor";
    onConfigureServerUrls?: () => void;
    onShowOtherServers?: () => void;
  }
  let { open = $bindable(), anchor, side = "left", align = "start", focusOnClose = "input", onConfigureServerUrls, onShowOtherServers }: Props = $props();

  const settings = getSettingsContext();
  const sections = projectPanelSections(getClientShellContext().supportsNativeSettings);
  const hidden = $derived(settings.projectPanelHiddenItems);
  const agent = getAgentContext();
  const usageProviders = $derived(usageProviderChoices(agent.agents));
  const shownUsageProviders = $derived(
    usageProviders.filter((provider) => isPanelItemShown(hidden, usageProviderItemId(provider.id))).length,
  );
</script>

{#snippet checkbox(id: ProjectPanelItemId, label: string, disabled: boolean)}
  <DropdownMenu.CheckboxItem
    closeOnSelect={false}
    {disabled}
    bind:checked={
      () => isPanelItemShown(hidden, id),
      (shown) => settings.setPersonal("projectPanelHiddenItems", withPanelItemShown(hidden, id, shown))
    }
  >
    {label}
  </DropdownMenu.CheckboxItem>
{/snippet}

<DropdownMenu.Root bind:open>
  <DropdownMenu.Content
    customAnchor={anchor}
    {side}
    {align}
    sideOffset={6}
    collisionPadding={8}
    onInteractOutside={(event) => {
      // The trigger toggles the menu itself; do not close and reopen here.
      if (anchor instanceof HTMLElement && anchor.contains(event.target as Node | null)) event.preventDefault();
    }}
    onCloseAutoFocus={(event) => {
      event.preventDefault();
      if (focusOnClose === "anchor" && anchor instanceof HTMLElement) anchor.focus();
      else requestInputFocus();
    }}
    class="w-[min(16rem,calc(100vw-2rem))]"
  >
    <!-- One submenu per section: the section itself, then each kind of row
         in it. The rows of a hidden section cannot show, so they wait. -->
    {#each sections as section (section.id)}
      {#if section.rows.length === 0}
        {@render checkbox(section.id, section.label, false)}
      {:else}
        {@const sectionShown = isPanelItemShown(hidden, section.id)}
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger>
            <span class="min-w-0 flex-1 truncate">{section.label}</span>
            <span class="shrink-0 tabular-nums text-(--solus-text-tertiary)">
              {sectionShown ? `${shownRowCount(hidden, section)} of ${section.rows.length}` : "Hidden"}
            </span>
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent class="w-[min(16rem,calc(100vw-2rem))]">
            {@render checkbox(section.id, `Show ${section.label}`, false)}
            <DropdownMenu.Separator />
            {#each section.rows as row (row.id)}
              {#if row.id === "environment.usage" && usageProviders.length > 0}
                <!-- Usage shows one meter per provider; each can hide on its own. -->
                {@const usageShown = sectionShown && isPanelItemShown(hidden, row.id)}
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger disabled={!sectionShown}>
                    <span class="min-w-0 flex-1 truncate">{row.label}</span>
                    <span class="shrink-0 tabular-nums text-(--solus-text-tertiary)">
                      {usageShown
                        ? `${shownUsageProviders} of ${usageProviders.length}`
                        : "Hidden"}
                    </span>
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.SubContent class="w-[min(16rem,calc(100vw-2rem))]">
                    {@render checkbox(row.id, `Show ${row.label}`, !sectionShown)}
                    <DropdownMenu.Separator />
                    {#each usageProviders as provider (provider.id)}
                      {@render checkbox(usageProviderItemId(provider.id), provider.label, !usageShown)}
                    {/each}
                  </DropdownMenu.SubContent>
                </DropdownMenu.Sub>
              {:else}
                {@render checkbox(row.id, row.label, !sectionShown)}
              {/if}
            {/each}
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
      {/if}
    {/each}
    <DropdownMenu.Separator />
    {#if onConfigureServerUrls}
      <DropdownMenu.Item onSelect={onConfigureServerUrls}>Server URLs…</DropdownMenu.Item>
    {/if}
    {#if onShowOtherServers}
      <DropdownMenu.Item onSelect={onShowOtherServers}>Servers in other checkouts</DropdownMenu.Item>
    {/if}
    <DropdownMenu.Item
      disabled={isDefaultPanelHiddenItems(hidden)}
      onSelect={() => settings.setPersonal("projectPanelHiddenItems", [...DEFAULT_PERSONAL_SETTINGS.projectPanelHiddenItems])}
    >
      Reset to default
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
