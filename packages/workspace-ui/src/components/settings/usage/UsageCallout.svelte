<script lang="ts">
  import type { Snippet } from "svelte";

  type CalloutKind = "info" | "note" | "warning" | "caution";

  interface Props {
    kind: CalloutKind;
    label?: string;
    role?: "note" | "alert" | "status";
    class?: string;
    children: Snippet;
    action?: Snippet;
  }

  let { kind, label, role = kind === "warning" || kind === "caution" ? "alert" : "note", class: className = "", children, action }: Props = $props();

  const DEFAULT_LABELS = {
    info: "Info",
    note: "Note",
    warning: "Warning",
    caution: "Caution",
  } as const satisfies Record<CalloutKind, string>;

  const heading = $derived(label ?? DEFAULT_LABELS[kind]);
</script>

<!-- The prose callout card (prose.css): the kind's icon, its name, then the text.
     `info` takes the note's colour and icon. The action sits at the end of the
     label row. -->
<div
  {role}
  aria-live={role === "alert" ? "polite" : undefined}
  data-kind={kind}
  class="prose-callout text-[13px] {className}"
>
  <span class="prose-callout-label">{heading}</span>
  <div class="prose-callout-body leading-[1.45] text-foreground/90">
    {@render children()}
  </div>
  {#if action}
    <div class="col-start-2 row-start-1 flex items-center self-center justify-self-end">
      {@render action()}
    </div>
  {/if}
</div>
