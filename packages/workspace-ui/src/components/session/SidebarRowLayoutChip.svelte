<script lang="ts">
  import { ChevronDown as CaretDownIcon, GripVertical as GripIcon, MoveHorizontal as SpaceIcon } from "@lucide/svelte";
  import type { Component } from "svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import type { SidebarRowItemForm } from "./lib/sidebar-row-layout";

  /**
   * One item of the row layout editor's lanes. The chip is the drag handle and
   * takes the arrow keys; an item with more than one look carries its form
   * menu on its right edge, past a hairline. A spacer is drawn as the space it
   * makes: a dashed chip that stretches to fill its line, as it does in the row.
   * The hover action and tooltip lanes use the same chip, without forms.
   */
  interface Props {
    token: { readonly id: string; readonly key: string; readonly form: SidebarRowItemForm | null };
    label: string;
    /** The handle's accessible name: the item, its lane, and its place. */
    ariaLabel: string;
    icon: Component<{ size?: number; class?: string }>;
    forms: ReadonlyArray<{ value: SidebarRowItemForm; label: string }>;
    isHidden: boolean;
    isDragged: boolean;
    /** The drop gap is before this chip, or after it at the end of its lane. */
    marksBefore: boolean;
    marksAfter: boolean;
    onForm: (form: SidebarRowItemForm) => void;
    onpointerdown: (event: PointerEvent) => void;
    onpointermove: (event: PointerEvent) => void;
    onpointerup: (event: PointerEvent) => void;
    onpointercancel: () => void;
    onclick: (event: MouseEvent) => void;
    onkeydown: (event: KeyboardEvent) => void;
  }

  let {
    token,
    label,
    ariaLabel,
    icon: Icon,
    forms,
    isHidden,
    isDragged,
    marksBefore,
    marksAfter,
    onForm,
    onpointerdown,
    onpointermove,
    onpointerup,
    onpointercancel,
    onclick,
    onkeydown,
  }: Props = $props();

  const isSpacer = $derived(token.id === "spacer");
  const formLabel = $derived(forms.find((form) => form.value === token.form)?.label ?? "");
</script>

<div
  role="listitem"
  data-row-chip={token.key}
  class="relative flex h-8 min-w-0 items-center rounded-lg border pointer-coarse:h-10 {isSpacer
    ? 'min-w-24 flex-1 border-dashed border-[color-mix(in_oklch,var(--foreground)_22%,transparent)]'
    : 'border-border bg-background shadow-[0_1px_1px_color-mix(in_oklch,var(--foreground)_4%,transparent)]'} {isHidden && !isSpacer
    ? 'opacity-70'
    : ''} {isDragged ? 'opacity-40' : ''} {marksBefore
    ? "before:absolute before:inset-y-1 before:-left-[0.25rem] before:w-0.5 before:rounded-full before:bg-primary before:content-['']"
    : ''} {marksAfter
    ? "after:absolute after:inset-y-1 after:-right-[0.25rem] after:w-0.5 after:rounded-full after:bg-primary after:content-['']"
    : ''}"
>
  <button
    type="button"
    data-row-chip-handle
    aria-label={ariaLabel}
    aria-describedby="sidebar-row-layout-keys"
    class="flex h-full min-w-0 flex-1 cursor-grab touch-none items-center gap-[0.4375rem] overflow-hidden rounded-lg pl-[0.4375rem] select-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:cursor-grabbing {isSpacer
      ? 'justify-center pr-[0.6875rem]'
      : forms.length > 0
        ? 'pr-2'
        : 'pr-[0.6875rem]'}"
    {onpointerdown}
    {onpointermove}
    {onpointerup}
    {onpointercancel}
    {onclick}
    {onkeydown}
  >
    <GripIcon size={14} class="-mx-1 size-3.5 shrink-0 text-[color-mix(in_oklch,var(--foreground)_25%,transparent)]" aria-hidden="true" />
    {#if isSpacer}
      <SpaceIcon size={15} class="size-[0.9375rem] shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
      <span class="truncate text-[13px] leading-[1.125rem] text-(--solus-text-tertiary)">Space</span>
    {:else}
      <Icon size={15} class="size-[0.9375rem] shrink-0 text-(--solus-text-secondary)" />
      <span class="truncate text-workspace-chrome font-medium whitespace-nowrap text-foreground">{label}</span>
    {/if}
  </button>
  {#if forms.length > 0}
    <span class="h-4 w-px shrink-0 bg-border" aria-hidden="true"></span>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            aria-label="{label} look: {formLabel}"
            class="flex h-full shrink-0 cursor-pointer items-center gap-1 rounded-r-lg pr-2 pl-2 text-[13px] leading-[1.125rem] text-(--solus-text-tertiary) hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-expanded:text-foreground"
          >
            <span class="whitespace-nowrap">{formLabel}</span>
            <CaretDownIcon size={12} class="size-3 shrink-0" aria-hidden="true" />
          </button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="bottom" align="start" sideOffset={6} class="w-max min-w-40">
        <DropdownMenu.RadioGroup value={token.form ?? ""}>
          {#each forms as form (form.value)}
            <DropdownMenu.RadioItem value={form.value} onSelect={() => onForm(form.value)}>
              <span class="truncate">{form.label}</span>
            </DropdownMenu.RadioItem>
          {/each}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
</div>
