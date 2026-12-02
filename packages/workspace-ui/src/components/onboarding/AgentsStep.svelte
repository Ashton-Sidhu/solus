<script lang="ts">
  /**
   * The Agents step on desktop and in a browser paired to a host: the host's
   * own Claude Code and Codex logins, through the same setup session Settings
   * uses. These logins stay on the host, also in the desktop account flow:
   * cloud hosts sign in on their own (docs/plans/one-page-onboarding.md
   * decision 7). A sign-in that waits shows only what the person acts on: the
   * device code, in monospace because each character counts, or a field for
   * the code the page gives back. The row's own line says what to do.
   */
  import { onMount } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { localApi } from "@solus/client-core/local-api";
  import { ArrowUpRight as ExternalIcon, LoaderCircle as SpinnerIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { codingProviderRows } from "../servers/lib/host-onboarding";
  import AgentRow from "./AgentRow.svelte";
  import { agentRow } from "./lib/agent-rows";
  import type { HostSetupSession } from "../servers/host-setup.store.svelte";
  import type { SetupAgent } from "@solus/contracts/types";

  /** `setup`: the host's setup session, which first-run onboarding and a new host's setup each pass. */
  let { setup, machineNoun }: { setup: HostSetupSession; machineNoun: string } = $props();
  const rows = $derived(
    codingProviderRows({
      readiness: setup.readiness,
      stages: setup.providerStages,
      add: (agent, options) => void setup.addProvider(agent, options),
    }),
  );
  const codes = $state<Partial<Record<SetupAgent, string>>>({});
  /**
   * The sign-in each agent's pasted code went to. Its Connect says Checking until
   * the host ends that sign-in, which takes the field away; a new sign-in is a new
   * one, so its field starts fresh.
   */
  const sentTo = new SvelteMap<SetupAgent, ReturnType<HostSetupSession["verificationFor"]>>();

  onMount(() => {
    setup.retain();
    // A remote client's host can settle after the probe `start()` made.
    if (!setup.readiness && !setup.readinessLoading) void setup.refreshReadiness();
    return () => setup.release();
  });

  async function submitCode(event: SubmitEvent, agent: SetupAgent) {
    event.preventDefault();
    const code = codes[agent]?.trim();
    const verification = setup.verificationFor(agent);
    if (!code || !verification || sentTo.get(agent) === verification) return;
    sentTo.set(agent, verification);
    try {
      await setup.submitAgentSignInCode(agent, code);
    } catch {
      // The host refused the code: the row says why, and the field takes another.
      sentTo.delete(agent);
    }
  }
</script>

{#if setup.readinessError && !setup.readiness}
  <div class="flex min-h-12 items-center gap-3.5">
    <span class="w-5 shrink-0"></span>
    <p class="m-0 min-w-0 flex-1 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">Could not check this {machineNoun}: {setup.readinessError}</p>
    <Button variant="outline" size="sm" class="h-7.5 rounded-md px-3 text-[13px]" onclick={() => void setup.refreshReadiness()}>Try again</Button>
  </div>
{:else}
  {#each rows as row (row.id)}
    {@const agent = row.id as SetupAgent}
    {@const verification = setup.verificationFor(agent)}
    {@const view = agentRow({ row, verification, machineNoun })}
    {@const failure = setup.stepError?.provider === agent ? setup.stepError.message : null}
    {@const isChecking = !!verification && sentTo.get(agent) === verification}
    <AgentRow {agent} name={row.label} detail={failure ?? view.detail} trailing={view.trailing} onaction={row.run}>
      {#if verification}
        <div class="flex flex-col gap-2 pb-2 pl-8.5">
          {#if verification.userCode}
            <div class="flex items-center gap-2.5 text-[13px] leading-4.5 text-(--solus-text-secondary)">
              Enter this code on the sign-in page
              <span class="rounded-md border border-border px-2 py-0.5 font-mono text-[14px] font-medium tracking-[0.08em] text-(--solus-text-primary) select-all">{verification.userCode}</span>
            </div>
          {/if}
          {#if verification.requiresCodeInput}
            <form class="flex gap-2" onsubmit={(event) => submitCode(event, agent)}>
              <!-- The page's own field look (CodeStep's search): the shared form fill is white on this white page, with no edge at rest. -->
              <Input bind:value={codes[agent]} disabled={isChecking} placeholder="Paste code" aria-label="{row.label} sign-in code" class="h-8.5 flex-1 rounded-md border border-border bg-transparent px-3 text-[13px] text-(--solus-text-primary) placeholder:text-(--solus-text-tertiary) focus-visible:border-ring focus-visible:ring-0" autocomplete="off" spellcheck={false} />
              <Button type="submit" variant="outline" disabled={isChecking} class="h-8.5 gap-1.5 rounded-md px-3 text-[13px]">
                {#if isChecking}<SpinnerIcon size={13} class="animate-spin motion-reduce:animate-none" aria-hidden="true" /><span class="sr-only">Checking</span>{:else}Connect{/if}
              </Button>
            </form>
          {/if}
          <div class="flex items-center gap-1.5 text-[13px] leading-4.5 text-(--solus-text-tertiary)">
            Browser didn’t open?
            <button
              type="button"
              class="inline-flex items-center gap-0.5 rounded-sm font-medium text-(--solus-text-primary) underline decoration-1 underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
              onclick={() => void localApi.openExternal(verification.verificationUrl)}
            >Open the sign-in page <ExternalIcon size={12} /></button>
            <span class="flex-1"></span>
            <button
              type="button"
              class="rounded-sm hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring"
              onclick={() => void setup.cancelAgentSignIn(agent)}
            >Cancel</button>
          </div>
        </div>
      {/if}
    </AgentRow>
  {/each}
{/if}
