<script lang="ts">
  import type { Component, Snippet } from "svelte";
  import {
    Empty,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
    EmptyDescription,
    EmptyContent,
  } from "./empty";

  let {
    icon,
    tone = "accent",
    title,
    compact = false,
    children,
    actions,
  }: {
    icon?: Component<{ size?: number; weight?: string }>;
    tone?: "accent" | "muted";
    title?: string;
    compact?: boolean;
    children?: Snippet;
    actions?: Snippet;
  } = $props();
</script>

<Empty class={compact ? "px-4 py-10" : "px-4 py-16"}>
  <EmptyHeader>
    {#if icon}
      {@const Icon = icon}
      <EmptyMedia
        variant="icon"
        class="mb-1 size-12 rounded-full [&_svg:not([class*='size-'])]:size-[1.375rem] {tone ===
 'accent'
 ? 'bg-(--solus-accent-light) text-(--solus-accent) shadow-[0_0_0_0.4375rem_color-mix(in_srgb,var(--solus-accent-light)_45%,transparent)]'
 : 'bg-(--solus-surface-hover) font-secondary text-(--solus-text-secondary) shadow-[0_0_0_0.4375rem_color-mix(in_srgb,var(--solus-surface-hover)_45%,transparent)]'}"
      >
        <Icon weight="fill" />
      </EmptyMedia>
    {/if}
    {#if title}
      <EmptyTitle
        class="text-sm font-medium text-(--solus-text-primary)"
      >
        {title}
      </EmptyTitle>
    {/if}
    {#if children}
      <EmptyDescription
        class="max-w-[25rem] text-sm leading-[1.55] text-(--solus-text-tertiary)"
      >
        {@render children()}
      </EmptyDescription>
    {/if}
  </EmptyHeader>
  {#if actions}
    <EmptyContent class="w-auto max-w-none flex-row flex-wrap justify-center">
      {@render actions()}
    </EmptyContent>
  {/if}
</Empty>
