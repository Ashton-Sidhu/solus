<script lang="ts">
  import { getLocalTimeZone, parseDate } from "@internationalized/date";
  import { Calendar as CalendarBlankIcon, ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import { cn } from "@solus/workspace-ui/lib/utils.js";
  import { Button } from "./button";
  import { Calendar } from "./calendar";
  import * as Popover from "./popover";
  import { Separator } from "./separator";
  import { TimeField } from "./time-field";

  interface Props {
    value: string;
    onChange: (value: string) => void;
    class?: string;
    expanded?: boolean;
  }

  let { value, onChange, expanded = false, class: className }: Props = $props();
  const id = $props.id();
  let open = $state(false);

  const datePart = $derived(value.split("T")[0] || "");
  const timePart = $derived(value.split("T")[1] || "09:00");
  const calValue = $derived.by(() => {
    try {
      return parseDate(datePart);
    } catch {
      return undefined;
    }
  });
  const dateLabel = $derived(
    calValue
      ? calValue.toDate(getLocalTimeZone()).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "Select date",
  );
</script>

{#snippet calendar()}
  <Calendar
    type="single"
    value={calValue}
    onValueChange={(date) => {
      if (!date) return;
      onChange(`${date.toString()}T${timePart}`);
      open = false;
    }}
    captionLayout="dropdown"
    class="px-2.5 py-1.5 [--cell-size:1.625rem] [&_td]:text-xs [&_th]:text-xs [&_select+span]:gap-0.5 [&_select+span]:ps-1.5 [&_select+span]:pe-0.5 [&_select+span]:text-xs [&_select+span>svg]:size-3 pointer-coarse:[--cell-size:2.25rem] pointer-coarse:px-3 pointer-coarse:py-2 pointer-coarse:[&_td]:text-xs pointer-coarse:[&_th]:text-xs pointer-coarse:[&_select+span]:text-xs"
  />
{/snippet}

{#if expanded}
  <div class={cn("flex flex-col gap-2", className)}>
    <div class="self-center">
      {@render calendar()}
    </div>
    <div class="flex items-center justify-between gap-2 px-2.5">
      <label for={`${id}-time`} class="text-workspace-chrome text-muted-foreground">Time</label>
      <TimeField
        id={`${id}-time`}
        value={timePart}
        onChange={(next) => onChange(`${datePart}T${next}`)}
      />
    </div>
  </div>
{:else}
  <div
    class={cn(
      "border-input focus-within:border-ring focus-within:ring-ring/50 inline-flex h-8 w-fit min-w-[min(14rem,100%)] items-center rounded-lg border bg-transparent text-sm transition-colors focus-within:ring-3 pointer-coarse:h-10",
      className,
    )}
  >
    <Popover.Root bind:open>
      <Popover.Trigger id={`${id}-date`}>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            aria-label="Date"
            class="h-full min-w-0 flex-1 cursor-pointer justify-start gap-1.5 rounded-l-lg rounded-r-none px-2 text-[length:inherit] font-normal focus-visible:border-transparent focus-visible:bg-(--solus-accent-light) focus-visible:ring-0"
          >
            <CalendarBlankIcon class="size-3.5 text-muted-foreground" />
            <span class="min-w-0 flex-1 truncate text-left" class:text-muted-foreground={!calValue}>
              {dateLabel}
            </span>
            <CaretDownIcon weight="bold" class="size-2.5 text-muted-foreground" />
          </Button>
        {/snippet}
      </Popover.Trigger>
      <Popover.Content
        side="top"
        align="start"
        class="z-[10002] w-auto gap-0 overflow-hidden rounded-2xl border border-(--solus-popover-border) bg-(--solus-popover-bg) p-0 shadow-[shadow:var(--solus-popover-shadow)] ring-0 backdrop-blur-xl"
      >
        {@render calendar()}
      </Popover.Content>
    </Popover.Root>

    <Separator orientation="vertical" class="data-[orientation=vertical]:h-4" />

    <TimeField
      id={`${id}-time`}
      value={timePart}
      onChange={(next) => onChange(`${datePart}T${next}`)}
      class="h-full rounded-l-none rounded-r-lg border-0 px-1.5 text-[length:inherit] transition-colors hover:bg-muted focus-within:border-transparent focus-within:ring-0 pointer-coarse:h-full"
    />
  </div>
{/if}
