<script lang="ts">
  import { Button } from "../ui/button";
  import * as Tooltip from "../ui/tooltip";
  import type { SessionAction } from "./lib/session-actions";

  let { action, id, opensDialog = false, expanded, pressed }: {
    action: SessionAction;
    id?: string;
    opensDialog?: boolean;
    expanded?: boolean;
    pressed?: boolean;
  } = $props();
</script>

<Tooltip.Root delayDuration={150} ignoreNonKeyboardFocus>
  <Tooltip.Trigger
    {id}
    onclick={() => {
      if (!action.disabledReason) action.run();
    }}
    aria-disabled={action.disabledReason ? true : undefined}
    aria-haspopup={opensDialog ? "dialog" : undefined}
    aria-expanded={expanded}
    data-session-action={action.id}
    data-jump-to-end={action.id === "end" ? "" : undefined}
    aria-label={action.label}
    aria-pressed={pressed}
  >
    {#snippet child({ props })}
      <Button
        {...props}
        variant="ghost"
        size="sm"
        class="relative h-7 rounded-full after:absolute after:-inset-x-0.5 after:-inset-y-2 after:content-[''] font-normal text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:text-(--solus-text-primary) aria-pressed:text-(--solus-accent) data-jump-to-end:border-[color:var(--solus-container-border)] data-jump-to-end:bg-[color:var(--solus-popover-bg)] data-jump-to-end:text-[color:var(--solus-text-primary)] [&_svg]:fill-transparent aria-pressed:[&_svg]:fill-current [&_svg]:size-4! w-7 px-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      >
        <action.icon size={16} />
        {#if action.count !== undefined}
          <span
            class="pointer-events-none absolute top-px right-0 h-3 min-w-3 rounded-full bg-[color-mix(in_oklch,var(--foreground)_10%,var(--background))] px-[3px] text-center text-[0.5625rem] leading-3 font-semibold tabular-nums text-(--solus-text-secondary)"
            aria-hidden="true"
          >{action.count > 9 ? "9+" : action.count}</span>
        {/if}
      </Button>
    {/snippet}
  </Tooltip.Trigger>
  <Tooltip.Content
    sideOffset={8}
    value={{ label: action.disabledReason ?? action.label, shortcut: action.disabledReason ? "" : action.shortcut }}
  />
</Tooltip.Root>
