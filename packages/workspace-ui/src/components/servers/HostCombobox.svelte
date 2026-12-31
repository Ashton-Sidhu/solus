<script lang="ts">
  import type { ComponentProps } from "svelte";
  import { ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import * as Popover from "../ui/popover";
  import { getPopoverLayer } from "../popoverLayer.svelte";
  import HostComboboxList from "./HostComboboxList.svelte";
  import { hostOptionLabel } from "./lib/host-options";

  type Content = ComponentProps<typeof Popover.Content>;
  type Props = ComponentProps<typeof HostComboboxList> & {
    open?: boolean;
    triggerEl?: HTMLElement | null;
    trigger?: ComponentProps<typeof Popover.Trigger>["child"];
    placeholder?: string;
    disabled?: boolean;
    compact?: boolean;
    side?: Content["side"];
    align?: Content["align"];
    anchor?: HTMLElement | null;
    onOpenChange?: (open: boolean) => void;
    onOpenAutoFocus?: Content["onOpenAutoFocus"];
    onCloseAutoFocus?: Content["onCloseAutoFocus"];
  };

  let {
    open = $bindable(false),
    triggerEl = $bindable(null),
    trigger,
    placeholder = "Choose a host",
    disabled = false,
    compact = false,
    side = "bottom",
    align = "end",
    anchor,
    onOpenChange,
    onOpenAutoFocus,
    onCloseAutoFocus,
    label,
    options,
    selected,
    onSelect,
    multiple = false,
    wide = false,
    ...list
  }: Props = $props();

  const layer = getPopoverLayer();
  const chosen = $derived(options.find((option) => option.id === selected[0]));

  function select(id: string) {
    if (!multiple) open = false;
    onSelect(id);
  }

  // A dialog around the picker also closes on Escape, so the key stops here.
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    open = false;
    onOpenChange?.(false);
  }
</script>

<Popover.Root bind:open {onOpenChange}>
  <Popover.Trigger bind:ref={triggerEl}>
    {#snippet child({ props })}
      {#if trigger}
        {@render trigger({ props })}
      {:else}
        <Button
          {...props}
          variant="outline"
          size={compact ? "xs" : "sm"}
          aria-label="{label}: {chosen ? hostOptionLabel(chosen) : placeholder}"
          class="{compact ? 'text-xs' : 'h-8 min-w-24 rounded-lg px-2.5 text-[length:inherit]'} max-w-full min-w-0 justify-between gap-1.5 overflow-hidden border-input bg-white font-normal text-foreground shadow-xs/5 hover:bg-white hover:text-foreground aria-expanded:border-(--solus-accent) aria-expanded:bg-white dark:bg-input/30 dark:hover:bg-input/30 dark:aria-expanded:bg-input/30"
          {disabled}
        >
          <span class="truncate">{chosen ? hostOptionLabel(chosen) : placeholder}</span>
          <CaretDownIcon size={14} class="-me-1 shrink-0 text-muted-foreground opacity-80" />
        </Button>
      {/if}
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    data-solus-ui
    data-testid="host-combobox"
    portalProps={{ to: layer.el ?? undefined }}
    customAnchor={anchor ?? undefined}
    {side}
    {align}
    sideOffset={6}
    collisionPadding={8}
    {onOpenAutoFocus}
    {onCloseAutoFocus}
    onkeydown={closeOnEscape}
    aria-label={label}
    class="menu-surface z-[10002] {wide ? 'w-[min(32rem,calc(100vw-2rem))]' : 'w-[min(18.75rem,calc(100vw-1rem))]'} gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome lg:text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0 [&_.menu-row]:text-workspace-chrome [&_[data-slot=command-input]]:text-workspace-chrome"
  >
    <HostComboboxList {...list} {label} {options} {selected} {multiple} {wide} onSelect={select} />
  </Popover.Content>
</Popover.Root>
