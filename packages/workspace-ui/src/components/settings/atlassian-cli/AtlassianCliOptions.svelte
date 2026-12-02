<script lang="ts">
  /**
   * A list to pick one of: the connection method of the Atlassian entry, or
   * the site of an account (docs/plans/atlassian-cli-server.md §3 and §6).
   * Native radio buttons, so the arrow keys move the choice.
   */
  interface Option {
    value: string;
    title: string;
    hint: string;
  }

  interface Props {
    /** What the list asks, for a screen reader. */
    legend: string;
    /** The name of the radio group; one for each list on screen. */
    name: string;
    options: Option[];
    value: string;
    disabled?: boolean;
  }

  let { legend, name, options, value = $bindable(), disabled = false }: Props = $props();
</script>

<fieldset class="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" {disabled}>
  <legend class="sr-only">{legend}</legend>
  {#each options as option (option.value)}
    <label class="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 has-checked:border-[color-mix(in_oklch,var(--solus-accent)_45%,transparent)] has-checked:bg-[color-mix(in_oklch,var(--solus-accent)_6%,transparent)] has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-default has-disabled:opacity-60 pointer-coarse:min-h-11">
      <input type="radio" {name} value={option.value} bind:group={value} class="mt-[3px] size-3.5 shrink-0 accent-(--solus-accent) outline-none" />
      <span class="flex min-w-0 flex-col">
        <span class="break-words font-medium text-foreground">{option.title}</span>
        {#if option.hint}<span class="text-pretty text-chrome-dense text-(--solus-text-secondary)">{option.hint}</span>{/if}
      </span>
    </label>
  {/each}
</fieldset>
