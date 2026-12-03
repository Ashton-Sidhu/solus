<script lang="ts">
  import {
    formatExactResetTime,
    formatUsagePercent,
    paceLabel,
    type UsageDisplayMode,
    type UsageModelGroupSection,
    type UsagePoolWindow,
  } from "@solus/client-core/usage-limits";
  import { formatShortResetClock, usageBarColor, usagePaceTextClass } from "./lib/usage-chart";
  import UsageQuotaChart from "./UsageQuotaChart.svelte";
  import UsageResetTimer from "./UsageResetTimer.svelte";

  interface Props {
    section: UsageModelGroupSection;
    providerLabel: string;
    displayMode: UsageDisplayMode;
  }

  let { section, providerLabel, displayMode }: Props = $props();
</script>

{#snippet quotaMeter(window: UsagePoolWindow)}
  {@const member = window.members[0]}
  {@const display = formatUsagePercent(
    window.remainingPercent,
    window.usedPercent,
    displayMode,
  )}
  {@const pacePos =
    displayMode === "used" ? window.paceUsedPercent : window.paceRemainingPercent}
  {@const suppressed = Boolean(member?.window.suppressedByWeekly)}
  {@const isSpent = window.tone === "spent" || suppressed}
  {@const barColor = usageBarColor(window.tone, member?.account.provider ?? "antigravity")}
  {@const shortReset = formatShortResetClock(member?.window.resetsAt ?? null)}
  {@const exactReset = formatExactResetTime(member?.window.resetsAt ?? null)}
  {@const countdown = member?.window.resetCountdown
    ? suppressed && member.window.resetCompact
      ? `reopens in ${member.window.resetCompact}`
      : member.window.resetCountdown
    : null}

  <div class="flex min-w-0 flex-col gap-1">
    <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
      <div class="flex flex-wrap items-baseline gap-x-2">
        <span class="font-medium text-foreground">{window.label}</span>
        {#if suppressed}
          <span class="font-medium text-(--solus-art-negative)">Blocked by weekly limit</span>
        {:else if window.pace}
          <span class={usagePaceTextClass(window.pace, false)}>{paceLabel(window.pace)}</span>
        {/if}
      </div>
      <div class="ml-auto flex flex-wrap items-baseline justify-end gap-x-2">
        {#if member && (member.window.resetsAt !== null || member.window.resetsLabel)}
          <UsageResetTimer
            resetsAt={member.window.resetsAt}
            resetsLabel={member.window.resetsLabel}
            verb={suppressed ? "reopens" : "resets"}
            class="text-muted-foreground"
            title={exactReset ? `Resets ${exactReset}` : undefined}
          />
        {/if}
        <span class="font-medium tabular-nums {isSpent ? 'text-(--solus-art-negative)' : 'text-foreground'}">
          {suppressed && displayMode === "remaining" ? `${display.formatted}% available` : `${display.formatted}${display.suffix}`}
        </span>
      </div>
    </div>

    <UsageQuotaChart
      barPercent={display.barPercent}
      pacePercent={pacePos}
      fillColor={barColor}
      spent={isSpent}
      compact
      {displayMode}
      valueLabel="{display.formatted}{display.suffix}"
      ariaLabel="{providerLabel}, {section.groupLabel ? `${section.groupLabel}, ` : ''}{window.label}, {display.formatted}{display.suffix}"
      ariaValueNow={display.value}
      resetSummary={countdown ? (shortReset ? `${countdown} · ${shortReset}` : countdown) : null}
    />

  </div>
{/snippet}

{#if section.windows.length > 0}
  <div class="flex min-w-0 flex-col gap-3">
    {#if section.groupLabel}
      <h3 class="text-[13px] font-semibold text-foreground">{section.groupLabel}</h3>
    {/if}
    {#each section.windows as window (window.id)}
      {@render quotaMeter(window)}
    {/each}
  </div>
{/if}
