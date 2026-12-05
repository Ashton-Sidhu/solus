<script lang="ts">
  import type { Component, Snippet } from "svelte";
  import { PanelLeft as SidebarSimpleIcon } from "@lucide/svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { getClientShellContext } from "../../contexts/app/client-shell.svelte";
  import * as Sidebar from "../ui/sidebar";

  interface Props {
    title?: string;
    side?: "left" | "right";
    open?: boolean;
    width?: number;
    managedWidth?: boolean;
    flush?: boolean;
    isElevated?: boolean;
    minWidth?: number;
    maxWidth?: number;
    staysAsColumn?: boolean;
    isResizing?: boolean;
    onAction?: () => void;
    actionIcon?: Component<{ size?: number }>;
    actionTooltip?: string;
    actionAriaLabel?: string;
    background?: string;
    headerLeading?: Snippet;
    headerActions?: Snippet;
    headerOnDark?: boolean;
    backdrop?: Snippet;
    region?: string;
    children: Snippet;
  }

  let {
    title,
    side = "left",
    open = true,
    width,
    managedWidth = false,
    flush = false,
    isElevated = true,
    minWidth = 160,
    maxWidth = 400,
    staysAsColumn = false,
    isResizing = false,
    onAction,
    actionIcon: ActionIcon = SidebarSimpleIcon,
    actionTooltip,
    actionAriaLabel,
    background,
    headerLeading,
    headerActions,
    headerOnDark = false,
    backdrop,
    region,
    children,
  }: Props = $props();

  const panelColorVar = $derived(
    side === "right" ? "--solus-sidebar-bg-right" : "--solus-sidebar-bg-left",
  );
  const shell = getClientShellContext();
  const panelBg = $derived(background ?? `var(${panelColorVar})`);
  const gutter = $derived(flush ? 0 : 8);
</script>

<div
  class="side-panel-shell"
  data-slot={region}
  class:side-panel-closed={!open && !staysAsColumn}
  class:side-panel-managed={managedWidth}
  class:side-panel-flush={flush}
  class:side-panel-resizing={isResizing}
  style:--panel-min-width="{minWidth}px"
  style:--panel-max-width="{maxWidth}px"
  style:--panel-root-width={managedWidth
    ? "100%"
    : width
      ? `${width - gutter}px`
      : undefined}
  style:width={managedWidth ? "100%" : open && width ? `${width}px` : undefined}
  aria-hidden={!open && !staysAsColumn}
>
  <div
    class:side-panel-root--column={!open && staysAsColumn}
    class="side-panel-root @container/rail flex h-full flex-col overflow-hidden bg-(--side-panel-bg,var(--solus-sidebar-bg)) [contain:layout_paint] {flush
 ? ''
 : 'rounded-2xl'} {flush
 ? ''
 : isElevated
 ? 'border border-[color-mix(in_srgb,var(--solus-container-border)_85%,transparent)] shadow-[0_1px_2px_rgba(42,38,24,0.03),0_8px_24px_-12px_rgba(42,38,24,0.08)] dark:shadow-none'
 : 'border border-[color-mix(in_srgb,var(--solus-text-primary)_8%,transparent)] shadow-[0_1px_2px_-1px_rgba(0,0,0,0.05)] dark:border-[color-mix(in_srgb,var(--solus-text-primary)_11%,transparent)] dark:shadow-none'}"
    style:--side-panel-bg={panelBg}
  >
    {#if backdrop}
      <div class="side-panel-backdrop pointer-events-none absolute inset-0 -z-1">
        {@render backdrop()}
      </div>
    {/if}
    <Sidebar.Provider {open}>
      <Sidebar.Root {side} collapsible="none" class="bg-transparent">
        {#if title || headerLeading || headerActions || onAction}
          <Sidebar.Header
          class="side-panel-header flex-row items-center gap-2 {open
 ? ''
 : 'side-panel-header--clipped'} {title || headerLeading
 ? 'justify-between'
 : 'justify-end'} {headerOnDark ? 'side-panel-header--on-dark' : ''} {flush
 ? 'border-b border-[color-mix(in_srgb,var(--solus-container-border)_50%,transparent)] px-2 py-0'
 : 'px-2.5 py-2'} {shell.hasInsetTitlebar &&
 side === 'left'
 ? 'side-panel-header--mac-left workspace-titlebar'
 : ''} {shell.hasInsetTitlebar &&
 side === 'left' &&
 !title
 ? 'side-panel-header--untitled'
 : ''}"
        >
          {#if title}
            <span
              class="side-panel-title text-xs font-medium text-(--solus-text-tertiary) uppercase"
              >{title}</span
            >
          {/if}
          {#if headerLeading}
            <div class="side-panel-leading flex min-w-0 items-center">
              {@render headerLeading()}
            </div>
          {/if}
          <div class="side-panel-actions inline-flex items-center gap-1">
            {#if headerActions}
              {@render headerActions()}
            {/if}
            {#if onAction}
              <TooltipUI.Root>
                <TooltipUI.Trigger>
                  {#snippet child({ props: tooltipProps })}
                    <button {...tooltipProps}
                class="flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-(--solus-text-tertiary) transition-[color,background-color,transform] duration-150 ease-in-out hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) active:scale-[0.96] active:bg-[color-mix(in_srgb,var(--solus-accent)_12%,transparent)]"
                onclick={onAction}
                aria-label={actionAriaLabel}
              >
                <ActionIcon size={12} />
              </button>
                  {/snippet}
                </TooltipUI.Trigger>
                <TooltipUI.Content value={actionTooltip} />
              </TooltipUI.Root>
            {/if}
          </div>
          </Sidebar.Header>
        {/if}
        <Sidebar.Content class="overflow-hidden {side === 'left' ? 'no-drag' : ''}">
          {@render children()}
        </Sidebar.Content>
      </Sidebar.Root>
    </Sidebar.Provider>
  </div>
</div>

<style>
  .side-panel-shell {
    --side-panel-window-inset: 5px;
    flex-shrink: 0;
    min-width: var(--panel-min-width, 160px);
    max-width: var(--panel-max-width, 400px);
    padding: 4px;
    background: transparent;
    overflow: hidden;
    visibility: visible;
    transition:
      width 240ms cubic-bezier(0.2, 0, 0, 1),
      min-width 240ms cubic-bezier(0.2, 0, 0, 1),
      padding 240ms cubic-bezier(0.2, 0, 0, 1),
      opacity 180ms cubic-bezier(0.2, 0, 0, 1),
      visibility 0s;
  }

  .side-panel-shell.side-panel-flush {
    --side-panel-window-inset: 0px;
    padding: 0;
  }

  .side-panel-shell.side-panel-managed {
    height: 100%;
    min-width: 0;
    max-width: none;
  }

  .side-panel-shell.side-panel-resizing {
    transition: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .side-panel-shell,
    .side-panel-shell.side-panel-closed {
      transition: none;
    }
  }

  .side-panel-shell.side-panel-closed {
    width: 0;
    min-width: 0;
    padding-left: 0;
    padding-right: 0;
    opacity: 0;
    pointer-events: none;
    visibility: hidden;
    transition:
      width 240ms cubic-bezier(0.2, 0, 0, 1),
      min-width 240ms cubic-bezier(0.2, 0, 0, 1),
      padding 240ms cubic-bezier(0.2, 0, 0, 1),
      opacity 180ms cubic-bezier(0.2, 0, 0, 1),
      visibility 0s 240ms;
  }

  .side-panel-root {
    width: var(--panel-root-width, 100%);
    height: 100%;
  }

  .side-panel-root {
    transition:
      background-color 240ms cubic-bezier(0.2, 0, 0, 1),
      border-color 240ms cubic-bezier(0.2, 0, 0, 1),
      box-shadow 240ms cubic-bezier(0.2, 0, 0, 1);
  }
  .side-panel-root.side-panel-root--column {
    background-color: transparent;
    border-color: transparent;
    box-shadow: none;
  }
  .side-panel-backdrop {
    transition: opacity 240ms cubic-bezier(0.2, 0, 0, 1);
  }
  .side-panel-root--column > .side-panel-backdrop {
    opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .side-panel-root,
    .side-panel-backdrop {
      transition: none;
    }
  }

  :global(.side-panel-header) {
    min-height: var(--solus-chrome-row-h, 2.5rem);
    transition: opacity 180ms cubic-bezier(0.2, 0, 0, 1);
  }

  :global(.side-panel-header--clipped) {
    opacity: 0;
    visibility: hidden;
    transition:
      opacity 180ms cubic-bezier(0.2, 0, 0, 1),
      visibility 0s 240ms;
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.side-panel-header),
    :global(.side-panel-header--clipped) {
      transition: none;
    }
  }

  :global(.side-panel-header--mac-left) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: var(--solus-titlebar-height, 2.375rem) auto;
    align-items: center;
    position: relative;
    top: calc(0px - var(--side-panel-window-inset));
    margin-bottom: calc(0px - var(--side-panel-window-inset));
    padding: 0 0.75rem 0.75rem 1rem;
  }

  :global(.side-panel-header--mac-left.side-panel-header--untitled) {
    padding-bottom: 0;
    margin-bottom: calc(0px - var(--side-panel-window-inset) - 0.625rem);
  }

  :global(.side-panel-header--mac-left .side-panel-title) {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  :global(.side-panel-header--mac-left .side-panel-actions) {
    grid-column: 2;
    grid-row: 1;
  }

  :global(.side-panel-header--mac-left .side-panel-leading) {
    grid-column: 1;
    grid-row: 1;
    margin-left: max(
      0px,
      calc(
        var(--solus-traffic-light-end) + 1.25rem -
          var(--side-panel-window-inset) - 1rem
      )
    );
  }

  .side-panel-shell[data-slot="session-sidebar"] :global(.side-panel-leading) {
    margin-left: max(
      0px,
      calc(var(--solus-sidebar-brand-left) - var(--side-panel-window-inset) - 0.625rem)
    );
  }

  .side-panel-shell[data-slot="session-sidebar"] :global(.side-panel-header--mac-left .side-panel-leading) {
    margin-left: max(
      0px,
      calc(var(--solus-sidebar-brand-left) - var(--side-panel-window-inset) - 1rem)
    );
  }

  :global(.side-panel-header--on-dark) {
    --solus-text-primary: #fff;
    --solus-text-tertiary: rgb(255 255 255 / 0.72);
    --solus-surface-hover: rgb(255 255 255 / 0.14);
    --foreground: #fff;
    --muted: rgb(255 255 255 / 0.14);
  }

</style>
