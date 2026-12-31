<script lang="ts">
  import type { ComponentProps } from "svelte";
  import HostComboboxList from "./HostComboboxList.svelte";

  let props: ComponentProps<typeof HostComboboxList> = $props();

  function keepKeysFromMenu(event: KeyboardEvent) {
    if (event.key !== "Escape") event.stopPropagation();
  }

  function focusSearch(el: HTMLElement) {
    el.querySelector<HTMLInputElement>("[data-slot=command-input]")?.focus();
  }
</script>

<div role="presentation" class="text-menu" onkeydown={keepKeysFromMenu} {@attach focusSearch}>
  <HostComboboxList {...props} />
</div>
