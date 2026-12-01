<script lang="ts" generics="T extends string">
  /** The open file's view (Markdown, HTML) as one item of the file actions
   *  pill: the current view as a label on the pill's own button shape, the
   *  views in a radio menu beneath it. */
  import { ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Button } from "../ui/button";
  import { PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import { requestInputFocus } from "../../lib/inputFocus";

  let {
    options,
    value,
    onSelect,
    ariaLabel,
  }: {
    options: ReadonlyArray<{ value: T; label: string }>;
    value: T;
    onSelect: (value: T) => void;
    ariaLabel: string;
  } = $props();

  const selectedLabel = $derived(
    options.find((option) => option.value === value)?.label ?? "",
  );
</script>

<DropdownMenu.Root
  onOpenChange={(next) => {
    if (!next) requestInputFocus();
  }}
>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="ghost"
        size="sm"
        aria-label={ariaLabel}
        class="{PAGE_PILL_ICON_BTN} h-7 cursor-pointer gap-1 px-2.5 text-workspace-chrome font-normal aria-expanded:bg-[var(--wash-3)] aria-expanded:text-foreground"
      >
        <span class="truncate">{selectedLabel}</span>
        <CaretDownIcon strokeWidth={1.5} class="-me-0.5 size-3.5 shrink-0 opacity-80" />
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-max min-w-(--bits-dropdown-menu-anchor-width) max-w-80">
    <DropdownMenu.RadioGroup {value}>
      {#each options as option (option.value)}
        <DropdownMenu.RadioItem value={option.value} onSelect={() => onSelect(option.value)}>
          <span class="truncate">{option.label}</span>
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
  </DropdownMenu.Content>
</DropdownMenu.Root>
