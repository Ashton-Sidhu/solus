<script lang="ts">
  import {
    AppWindow as ArtifactIcon,
    FileText as FileTextIcon,
    Folder as FolderIcon,
    MessageCirclePlus as NewSessionIcon,
    Presentation as PresentationIcon,
    Workflow as AutomationIcon,
  } from "@lucide/svelte";
  import type { PickerRecord } from "./lib/picker-records";

  interface Props {
    record: Exclude<PickerRecord, { type: "pullRequest" }>;
    size: number;
  }
  let { record, size }: Props = $props();
</script>

{#if record.type === "work"}
  {#if record.item.glyph === "artifact" || record.item.glyph === "app"}
    <ArtifactIcon {size} />
  {:else if record.item.glyph === "slides"}
    <PresentationIcon {size} />
  {:else}
    <FileTextIcon {size} />
  {/if}
{:else if record.type === "automation"}
  <AutomationIcon {size} />
{:else if record.type === "project"}
  <FolderIcon {size} />
{:else}
  <NewSessionIcon {size} />
{/if}
