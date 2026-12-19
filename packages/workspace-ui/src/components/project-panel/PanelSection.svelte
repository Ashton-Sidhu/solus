<script lang="ts">
  import type { PanelSectionId } from "./lib/panel-items";
  import type { Snippet } from "svelte";
  import { slide } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import { ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as Sidebar from "../ui/sidebar";

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  interface Props {
    title: string;
    sectionId: PanelSectionId;
    collapsed: boolean;
    onToggle: () => void;
    headerDetail?: string;
    headerBadge?: Snippet;
    headerExtra?: Snippet;
    titlebar?: boolean;
    onResizePointerDown?: (event: PointerEvent) => void;
    children: Snippet;
  }

  let {
    title,
    sectionId,
    collapsed,
    onToggle,
    headerDetail,
    headerBadge,
    headerExtra,
    titlebar = false,
    onResizePointerDown,
    children,
  }: Props = $props();

  function toggle() {
    onToggle();
    requestInputFocus();
  }
</script>

<Sidebar.Group
  role="group"
  data-panel-section={sectionId}
  data-panel-item={sectionId}
  class="group/section relative min-h-0 shrink-0 gap-0 rounded-2xl border border-[color-mix(in_srgb,var(--solus-text-primary)_8%,transparent)] bg-(--solus-container-bg) p-1.5 shadow-[0_1px_2px_-1px_rgba(0,0,0,0.05)] dark:border-[color-mix(in_srgb,var(--solus-text-primary)_11%,transparent)] dark:shadow-none {titlebar
    ? 'workspace-titlebar'
    : ''}"
>
  {#if onResizePointerDown}
    <span
      class="no-drag absolute inset-x-1 top-0 z-20 h-1 cursor-col-resize"
      aria-hidden="true"
      onpointerdown={onResizePointerDown}
    ></span>
    <span
      class="no-drag absolute inset-x-1 bottom-0 z-20 h-1 cursor-col-resize"
      aria-hidden="true"
      onpointerdown={onResizePointerDown}
    ></span>
    <span
      class="no-drag absolute inset-y-1 left-0 z-20 w-1 cursor-col-resize"
      aria-hidden="true"
      onpointerdown={onResizePointerDown}
    ></span>
    <span
      class="no-drag absolute inset-y-1 right-0 z-20 w-1 cursor-col-resize"
      aria-hidden="true"
      onpointerdown={onResizePointerDown}
    ></span>
  {/if}
  <Sidebar.GroupLabel
    class="group/header h-auto min-h-6 justify-between gap-1 py-0 pr-1.25 pl-1.5 text-chrome-shelf"
  >
    <button
      class="flex min-h-6 min-w-0 overflow-hidden cursor-grab items-center border-none bg-transparent font-medium text-(--solus-text-tertiary) uppercase transition-[color,transform] duration-150 hover:text-(--solus-text-primary) active:scale-[0.996] focus-visible:rounded-md focus-visible:shadow-[0_0_0_0.125rem_color-mix(in_srgb,var(--solus-accent)_35%,transparent)] focus-visible:outline-none {titlebar
        ? ''
        : 'flex-1'}"
      type="button"
      draggable="true"
      data-panel-drag
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      aria-expanded={!collapsed}
      onclick={toggle}
    >
      <span class="inline-flex min-w-0 items-center gap-1.5 truncate">
        <span class="shrink-0">{title}</span>
        {#if headerBadge}
          {@render headerBadge()}
        {/if}
        {#if headerDetail}
          <span
            class="min-w-0 truncate font-normal text-(--solus-text-tertiary) normal-case"
            aria-live="polite"
          >
            {headerDetail}
          </span>
        {/if}
      </span>
    </button>
    {#if headerExtra}
      <span
        class="min-w-0 shrink-0 font-normal text-(--solus-text-tertiary) {titlebar
          ? 'ml-auto'
          : ''}"
      >
        {@render headerExtra()}
      </span>
    {/if}
    <button
      class="flex size-4 shrink-0 cursor-pointer items-center justify-center border-none bg-transparent p-0 text-(--solus-text-tertiary) transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] {collapsed
 ? '-rotate-90 opacity-70'
 : 'opacity-60'}"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      onclick={toggle}
    >
      <CaretDownIcon size={14} weight="bold" />
    </button>
  </Sidebar.GroupLabel>
  {#if !collapsed}
    <div
      class="no-drag min-h-0 pt-1.5"
      transition:slide={{ duration: reduceMotion ? 0 : 180, easing: cubicOut }}
    >
      {@render children()}
    </div>
  {/if}
</Sidebar.Group>
