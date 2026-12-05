<script lang="ts">
  import { onMount, untrack } from "svelte";
  import {
    committedRenameValue,
    focusRenameInputText,
  } from "../../lib/rename-input";

  interface Props {
    value: string;
    class?: string;
    variant?: "row" | "band";
    onCommit: (next: string) => void;
    onCancel: () => void;
  }

  let {
    value,
    class: className = "",
    variant = "row",
    onCommit,
    onCancel,
  }: Props = $props();

  let draft = $state(untrack(() => value));
  let committed = false;
  let input = $state<HTMLInputElement | null>(null);

  onMount(() => {
    const frame = requestAnimationFrame(() => {
      if (input) focusRenameInputText(input);
    });
    return () => cancelAnimationFrame(frame);
  });

  function commit(): void {
    if (committed) return;
    committed = true;
    const next = committedRenameValue(draft, value);
    if (next === null) onCancel();
    else onCommit(next);
  }

  function cancel(): void {
    committed = true;
    onCancel();
  }
</script>

<span
  class="relative flex h-full min-w-0 flex-1 items-center {variant === 'row'
    ? '-ml-[0.3125rem]'
    : 'rounded-md bg-accent px-[0.15625rem] ring-1 ring-inset ring-border'}"
>
  <input
    bind:this={input}
    class="relative h-full min-w-0 flex-1 bg-transparent px-[0.3125rem] py-0 text-foreground outline-none selection:bg-[color:Highlight] {className}"
    bind:value={draft}
    name="session-name"
    aria-label="Name"
    onblur={commit}
    onclick={(event) => event.stopPropagation()}
    onkeydown={(event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        commit();
        event.currentTarget.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancel();
        event.currentTarget.blur();
      }
    }}
  />
</span>
