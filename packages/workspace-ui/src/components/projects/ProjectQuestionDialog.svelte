<script lang="ts">
  import { Button } from "../ui/button";
  import ProjectDialog from "./ProjectDialog.svelte";

  interface Props {
    title: string;
    text: string;
    yesLabel: string;
    noLabel: string;
    isDestructive?: boolean;
    onAnswer: (isYes: boolean) => void;
  }
  let { title, text, yesLabel, noLabel, isDestructive = false, onAnswer }: Props = $props();
</script>

<ProjectDialog {title} onClose={() => onAnswer(false)}>
  <p class="m-0 text-pretty text-muted-foreground">{text}</p>
  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" onclick={() => onAnswer(false)}>{noLabel}</Button>
      <Button variant={isDestructive ? "destructive" : "default"} size="sm" autofocus class="text-workspace-chrome pointer-coarse:min-h-11" onclick={() => onAnswer(true)}>{yesLabel}</Button>
    </div>
  {/snippet}
</ProjectDialog>
