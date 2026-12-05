<script lang="ts">
  import { Button } from "../ui/button";

  interface Props {
    hiddenCount: number;
    expanded: boolean;
    noun: string;
    onToggle: () => void;
  }

  let { hiddenCount, expanded, noun, onToggle }: Props = $props();
</script>

{#if hiddenCount > 0 || expanded}
  <div class="flex justify-center px-4 py-2">
    <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" onclick={onToggle}>
      {expanded ? `Show fewer ${noun}` : `Show ${hiddenCount} more`}
    </Button>
  </div>
{/if}
