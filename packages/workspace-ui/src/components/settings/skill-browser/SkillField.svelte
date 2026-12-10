<script lang="ts">
  import type { Snippet } from "svelte";
  import { Search } from "@lucide/svelte";
  import { Input } from "../../ui/input";

  interface Props {
    value: string;
    isBrowsing: boolean;
    placeholder: string;
    label: string;
    testId: string;
    trailing?: Snippet;
    oninput: (value: string) => void;
    onenter?: () => void;
  }

  let { value, isBrowsing, placeholder, label, testId, trailing, oninput, onenter }: Props = $props();

  let fieldEl = $state<HTMLInputElement | null>(null);

  export function focus() {
    fieldEl?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (!onenter || event.key !== "Enter" || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    onenter();
  }
</script>

<label class={["flex cursor-text items-center gap-2.5", isBrowsing ? "h-11" : "h-10 pointer-coarse:h-11"]}>
  <Search size={15} class="shrink-0 text-muted-foreground" aria-hidden="true" />
  <Input bare bind:ref={fieldEl} {value} oninput={(event) => oninput(event.currentTarget.value)} {onkeydown}
    class="min-w-0 flex-1 text-workspace-chrome" {placeholder} aria-label={label} autocomplete="off" spellcheck={false} data-testid={testId} />
  {@render trailing?.()}
</label>
