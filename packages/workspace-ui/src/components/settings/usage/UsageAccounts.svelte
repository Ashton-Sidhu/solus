<script lang="ts">
  import { formatUsagePercent, paceLabel, type UsageDisplayMode } from "@solus/client-core/usage-limits";
  import { usageAccountName, usageReset, usageScopeName, usageSource, type UsageAccountGroup } from "@solus/client-core/usage-balances";
  import { usageBarColor } from "./lib/usage-chart";
  import UsageAccountEmail from "./UsageAccountEmail.svelte";

  let { accounts, displayMode }: {
    accounts: readonly UsageAccountGroup[];
    displayMode: UsageDisplayMode;
  } = $props();
</script>

<div class="@container divide-y divide-border/60">
  {#each accounts as group (group.key)}
    {@const grouped = group.scopes.length > 1}
    {@const first = group.scopes[0]}
    <section class="flex min-w-0 flex-col gap-4 py-4 first:pt-0 last:pb-0">
      {#if grouped && first?.email}
        <UsageAccountEmail email={first.email} label={usageAccountName(first, true)} class="max-w-full self-start font-medium text-foreground" />
      {/if}
      {#each group.scopes as account (account.key)}
        <article class="grid min-w-0 gap-3 @min-[36rem]:grid-cols-[minmax(10rem,1fr)_2fr] @min-[36rem]:gap-6">
          <header class="flex min-w-0 flex-col gap-1">
            <div class="flex flex-wrap items-center gap-2">
              {#if grouped}
                <h4 class="text-sm font-medium break-words text-foreground">{usageScopeName(account)}</h4>
              {:else if account.email}
                <UsageAccountEmail email={account.email} label={usageAccountName(account)} class="max-w-full font-medium text-foreground" />
              {:else}
                <h3 class="text-sm font-medium break-words text-foreground">{usageAccountName(account)}</h3>
              {/if}
              {#if account.planType}
                <span class="rounded-md bg-(--wash-1) px-1.5 py-0.5 text-xs text-muted-foreground">{account.planType}</span>
              {/if}
            </div>
            <p class="text-xs leading-5 break-words text-muted-foreground">{usageSource(account)}</p>
          </header>
          <div class="flex min-w-0 flex-col gap-4">
            {#each account.balances as balance}
              <div class="flex flex-col gap-2">
                <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs font-medium">
                  {#if balance.label}<span class="text-foreground">{balance.label}</span>{/if}
                  <span class={balance.status === "blocked" ? "text-(--solus-art-negative)" : balance.status === "available" ? "text-(--solus-art-positive)" : "text-muted-foreground"}>
                    {balance.summary}
                  </span>
                </div>
                <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
                  {#each balance.windows as window (window.id)}
                    {@const value = formatUsagePercent(window.remainingPercent, window.usedPercent, displayMode)}
                    <div class="flex min-w-0 flex-col gap-1.5 text-xs">
                      <div class="flex flex-wrap items-baseline justify-between gap-1">
                        <span class="text-muted-foreground">{window.label}</span>
                        <span class="text-sm font-medium tabular-nums text-foreground">{value.formatted}{value.suffix}</span>
                      </div>
                      <div aria-hidden="true" class="h-1.5 overflow-hidden rounded-full bg-foreground/10">
                        <div class="h-full rounded-full" style:width="{value.barPercent}%" style:background-color={balance.status === "stale" ? "var(--muted-foreground)" : usageBarColor(window.tone, account.provider)}></div>
                      </div>
                      <div class="text-muted-foreground">{usageReset(window)}</div>
                      {#if balance.status === "available" && window.pace}
                        <div class="text-muted-foreground">{paceLabel(window.pace)}</div>
                      {/if}
                    </div>
                  {/each}
                </div>
              </div>
            {/each}
          </div>
        </article>
      {/each}
    </section>
  {/each}
</div>
