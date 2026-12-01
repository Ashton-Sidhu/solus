<script lang="ts">
  import * as DropdownMenu from "../../ui/dropdown-menu";

  /** One filter of the Organization scope: a chip that names what is in force and opens its choices. */
  interface Choice {
    value: string;
    label: string;
    count?: number;
  }

  interface Props {
    /** What the chip says with no choice in force: "All members", "Any status". */
    allLabel: string;
    choices: Choice[];
    /** The choice in force; null for all. */
    value: string | null;
    onChange: (value: string | null) => void;
    ariaLabel: string;
  }

  let { allLabel, choices, value, onChange, ariaLabel }: Props = $props();
  const active = $derived(choices.find((choice) => choice.value === value) ?? null);
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <button
        {...props}
        type="button"
        class={[
          "flex h-7 max-w-56 min-w-0 shrink-0 cursor-pointer items-center overflow-hidden rounded-md bg-(--wash-3) px-2.5 text-[12px] leading-4 outline-none transition-[background-color,scale] hover:bg-[color-mix(in_oklch,var(--foreground)_10%,transparent)] focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96] data-[state=open]:bg-[color-mix(in_oklch,var(--foreground)_10%,transparent)] pointer-coarse:tap-area",
          active ? "font-medium text-foreground" : "text-(--solus-text-secondary)",
        ]}
        aria-label={ariaLabel}
      >
        <span class="truncate">{active?.label ?? allLabel}</span>
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="bottom" align="start" sideOffset={6} class="w-[min(16rem,calc(100vw-2rem))]">
    <DropdownMenu.RadioGroup value={value ?? ""} onValueChange={(next) => onChange(next || null)}>
      <DropdownMenu.RadioItem value="">{allLabel}</DropdownMenu.RadioItem>
      {#each choices as choice (choice.value)}
        <DropdownMenu.RadioItem value={choice.value}>
          <span class="min-w-0 flex-1 truncate">{choice.label}</span>
          {#if choice.count !== undefined}
            <span class="text-muted-foreground tabular-nums">{choice.count.toLocaleString()}</span>
          {/if}
        </DropdownMenu.RadioItem>
      {/each}
    </DropdownMenu.RadioGroup>
  </DropdownMenu.Content>
</DropdownMenu.Root>
