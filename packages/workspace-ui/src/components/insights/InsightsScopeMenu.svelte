<script lang="ts">
  import { ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import InsightsPill from "./InsightsPill.svelte";
  import type { InsightsOrganization } from "./lib/organization-insights";

  /**
   * Which turns the page reads, in the crumb after "Insights" (docs/user/insights.md):
   * this machine, by its name, and, signed in, each organization the person belongs
   * to. With no organization there is nothing to switch to, so the name is text.
   */
  interface Props {
    organizations: InsightsOrganization[];
    /** Null for this machine. */
    currentOrganizationId: string | null;
    machineName: string;
    onMachine: () => void;
    onOrganization: (organizationId: string) => void;
  }

  let { organizations, currentOrganizationId, machineName, onMachine, onOrganization }: Props = $props();
  const currentLabel = $derived(
    currentOrganizationId === null
      ? machineName
      : (organizations.find((organization) => organization.organizationId === currentOrganizationId)?.name ?? "Organization"),
  );
</script>

{#if organizations.length === 0 && currentOrganizationId === null}
  <span class="min-w-0 truncate px-2.5 text-insights-chrome text-muted-foreground" title="This machine">{machineName}</span>
{:else}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <InsightsPill {...props} class="mx-1 max-w-56" aria-label="Insights scope: {currentLabel}">
          <span class="truncate">{currentLabel}</span>
          <CaretDownIcon class="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
        </InsightsPill>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="start" sideOffset={6} class="w-[min(18rem,calc(100vw-2rem))]">
      <DropdownMenu.RadioGroup
        value={currentOrganizationId ?? ""}
        onValueChange={(value) => (value ? onOrganization(value) : onMachine())}
      >
        <DropdownMenu.RadioItem value=""><span class="min-w-0 flex-1 truncate">{machineName}</span></DropdownMenu.RadioItem>
        {#if organizations.length > 0}
          <DropdownMenu.Separator />
          {#each organizations as organization (organization.organizationId)}
            <DropdownMenu.RadioItem value={organization.organizationId}>
              <span class="min-w-0 flex-1 truncate">{organization.name}</span>
            </DropdownMenu.RadioItem>
          {/each}
        {/if}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
