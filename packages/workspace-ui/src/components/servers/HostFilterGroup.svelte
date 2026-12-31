<script lang="ts">
  import type { ComponentProps } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { Server as HostsIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import HostMenuList from "./HostMenuList.svelte";
  import { hostOptionLabel } from "./lib/host-options";

  type Props = Omit<ComponentProps<typeof HostMenuList>, "heading" | "before" | "footer"> & { valueLabel?: string };
  let { label, options, selected, onSelect, multiple = false, valueLabel, ...list }: Props = $props();

  const narrowViewport = new MediaQuery("(max-width: 40rem)");
  let open = $state(false);
  let triggerEl = $state<HTMLElement | null>(null);
  const chosen = $derived(options.find((option) => option.id === selected[0]));

  function select(id: string) {
    onSelect(id);
    if (multiple) return;
    open = false;
    triggerEl?.focus();
  }
</script>

<DropdownMenu.Sub bind:open>
  <DropdownMenu.SubTrigger bind:ref={triggerEl} data-testid="host-filter">
    <HostsIcon size={14} class="shrink-0 text-muted-foreground" />
    <span class="min-w-0 flex-1 truncate">{label}</span>
    <span class="max-w-28 truncate text-muted-foreground">{valueLabel ?? (chosen ? hostOptionLabel(chosen) : "")}</span>
  </DropdownMenu.SubTrigger>
  <DropdownMenu.SubContent
    side={narrowViewport.current ? "bottom" : "right"}
    align={narrowViewport.current ? "end" : "start"}
    collisionPadding={8}
    class="w-72 max-w-[calc(100vw-1rem)] overflow-hidden p-0"
  >
    <HostMenuList {...list} {label} {options} {selected} {multiple} onSelect={select} />
  </DropdownMenu.SubContent>
</DropdownMenu.Sub>
