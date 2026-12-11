<script lang="ts">
  import { ChevronDown as CaretDownIcon, Sparkles as AgentIcon } from "@lucide/svelte";
  import type { SavedReview } from "@solus/contracts/settings";
  import { getSettingsContext, getWorkspaceContext, hosts } from "../../contexts";
  import { workPolicy } from "../../contexts/policy/work-policy.svelte";
  import { providerMark } from "../insights/lib/provider";
  import { runsOnLabel } from "../settings/prompt-list/lib/prompt-entries";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { reviewRefusal } from "./lib/agent-reviews";

  interface Props {
    serverId: string;
    isUnsent: boolean;
    onRun: (review: SavedReview) => void;
    onCustom: () => void;
  }
  let { serverId, isUnsent, onRun, onCustom }: Props = $props();

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  let open = $state(false);
  let opensComposer = false;

  const machine = $derived(open ? hosts.get(serverId).machine : null);
  const agents = $derived(machine?.state === "ready" ? machine.value.agents : null);
  const policy = $derived(open ? workPolicy(serverId) : null);
</script>

<DropdownMenu.Root bind:open>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        type="button"
        variant="ghost"
        class="relative h-[34px] shrink-0 cursor-pointer gap-1.5 rounded-full px-3 text-workspace-chrome font-normal text-foreground hover:bg-[var(--wash-1)] aria-expanded:bg-[var(--wash-1)] pointer-coarse:h-[42px] pointer-coarse:px-3.5"
        aria-label={isUnsent ? "Agent review, unsent draft" : "Agent review"}
        data-testid="open-agent-review"
      >
        <AgentIcon class="size-4 shrink-0 text-foreground" strokeWidth={1.5} aria-hidden="true" />
        <span class="@max-[26rem]/capsule:hidden">Agent review</span>
        <CaretDownIcon size={12} class="shrink-0 text-muted-foreground" aria-hidden="true" />
        {#if isUnsent}
          <span class="size-1.5 shrink-0 rounded-full bg-(--solus-accent)" aria-hidden="true"></span>
        {/if}
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content
    side="top"
    align="end"
    sideOffset={8}
    collisionPadding={8}
    class="max-h-[min(28rem,var(--bits-dropdown-menu-content-available-height))] w-[min(23rem,calc(100vw-2rem))] [&_.menu-row]:text-workspace-chrome"
    aria-label="Agent review"
    onCloseAutoFocus={(event) => {
      if (!opensComposer) return;
      opensComposer = false;
      event.preventDefault();
    }}
  >
    {#if settings.savedReviews.length > 0}
      <DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Saved reviews</DropdownMenu.Label>
      {#each settings.savedReviews as review (review.id)}
        {@const refusal = reviewRefusal(review.runsOn, agents, policy)}
        <DropdownMenu.Item
          class="h-auto min-h-9 gap-2.5 pointer-coarse:min-h-11"
          disabled={!!refusal}
          title={refusal ?? review.prompt}
          onSelect={() => {
            opensComposer = true;
            onRun(review);
          }}
        >
          <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
            <ProviderMark mark={providerMark(review.runsOn.provider)} size={14} transparent />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-px">
            <span class="truncate">{review.name || "Untitled review"}</span>
            {#if refusal}<span class="text-xs leading-[1.35] text-pretty text-muted-foreground">{refusal}</span>{/if}
          </span>
          <span class="max-w-[55%] shrink-0 truncate text-[13px] text-muted-foreground">{runsOnLabel(review.runsOn)}</span>
        </DropdownMenu.Item>
      {/each}
      <DropdownMenu.Separator />
    {/if}
    <DropdownMenu.Item
      class="min-h-9 pointer-coarse:min-h-11"
      onSelect={() => {
        opensComposer = true;
        onCustom();
      }}
    >
      <span class="min-w-0 flex-1 truncate">Custom review…</span>
      {#if isUnsent}<span class="shrink-0 text-[13px] text-muted-foreground">Not sent</span>{/if}
    </DropdownMenu.Item>
    <DropdownMenu.Item class="min-h-9 pointer-coarse:min-h-11" onSelect={() => session.showSettings("review")}>
      Edit saved reviews
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
