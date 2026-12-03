<script lang="ts">
  import {
    ChevronDown as CaretDownIcon,
    FileText as FileTextIcon,
    Plus as PlusIcon,
    Upload as UploadSimpleIcon,
  } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";

  interface Props {
    triggerClass: string;
    iconSize: number;
    onCreate: (type: "doc") => void;
    onImportFile: () => void;
  }
  let { triggerClass, iconSize, onCreate, onImportFile }: Props = $props();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <button {...props} type="button" class="text-workspace-chrome {triggerClass}" data-testid="workspace-new">
        <PlusIcon size={iconSize} weight="bold" class="shrink-0" />
        <span>New</span>
        <CaretDownIcon size={9} class="shrink-0 opacity-80" />
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={8} class="w-auto min-w-56 max-w-[min(20rem,calc(100vw-2rem))] whitespace-nowrap">
    <DropdownMenu.Label>Create</DropdownMenu.Label>
    <DropdownMenu.Item class="text-workspace-chrome" onSelect={() => onCreate("doc")}>
      <FileTextIcon size={14} /><span class="flex-1 text-left">Document</span>
    </DropdownMenu.Item>
    <DropdownMenu.Separator />
    <DropdownMenu.Item class="text-workspace-chrome" onSelect={onImportFile}>
      <UploadSimpleIcon size={14} /><span class="flex-1 text-left">Import .md…</span>
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
