<script lang="ts">
  import { ChevronDown as CaretDownIcon, Monitor as MachineIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import InsightsPill from "./InsightsPill.svelte";
  import type { InsightsOrganization } from "./lib/organization-insights";

  interface Props {
    organizations: InsightsOrganization[];
    currentOrganizationId: string | null;
    machineName: string;
    isOnlyMachine: boolean;
    onMachine: () => void;
    onOrganization: (organizationId: string) => void;
  }

  let { organizations, currentOrganizationId, machineName, isOnlyMachine, onMachine, onOrganization }: Props = $props();
  const currentLabel = $derived(
    currentOrganizationId === null
      ? machineName
      : (organizations.find((organization) => organization.organizationId === currentOrganizationId)?.name ?? "Organization"),
  );
</script>

{#if organizations.length === 0 && currentOrganizationId === null}
  {#if !isOnlyMachine}
    <span class="flex min-w-0 items-center gap-1.5 px-1 text-insights-chrome text-muted-foreground" title="Insights of {machineName}">
      <MachineIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span class="min-w-0 truncate @max-[34rem]:hidden">{machineName}</span>
    </span>
  {/if}
{:else}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <InsightsPill {...props} class="mx-1 max-w-56" aria-label="Insights scope: {currentLabel}">
          {#if currentOrganizationId === null}<MachineIcon class="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />{/if}
          <span class="truncate">{currentLabel}</span>
          <CaretDownIcon class="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
        </InsightsPill>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(18rem,calc(100vw-2rem))]">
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
