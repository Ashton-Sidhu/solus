<script lang="ts">
  import { ChevronDown as ChevronDownIcon } from "@lucide/svelte";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import type { InsightsOrganization } from "../lib/organization-insights";

  /**
   * Insights' scope switch, in the page head: This machine, then each organization
   * the signed-in person belongs to. Absent signed out, or in no organization, since
   * This machine is then the only scope.
   */
  interface Props {
    organizations: InsightsOrganization[];
    /** Null for This machine. */
    currentOrganizationId: string | null;
    machineName: string | null;
    onMachine: () => void;
    onOrganization: (organizationId: string) => void;
  }

  let { organizations, currentOrganizationId, machineName, onMachine, onOrganization }: Props = $props();
  const machineLabel = $derived(machineName ? `This machine · ${machineName}` : "This machine");
  const currentLabel = $derived(
    currentOrganizationId === null
      ? machineLabel
      : `Organization · ${organizations.find((organization) => organization.organizationId === currentOrganizationId)?.name ?? "Organization"}`,
  );
</script>

{#if organizations.length > 0 || currentOrganizationId !== null}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="flex h-7 max-w-64 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md px-2 text-[12px] leading-4 text-(--solus-text-secondary) outline-none hover:bg-(--wash-1) focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-(--wash-1) pointer-coarse:tap-area"
          aria-label="Insights scope: {currentLabel}"
        >
          <span class="truncate">{currentLabel}</span>
          <ChevronDownIcon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-[min(18rem,calc(100vw-2rem))]">
      <DropdownMenu.RadioGroup
        value={currentOrganizationId ?? ""}
        onValueChange={(value) => (value ? onOrganization(value) : onMachine())}
      >
        <DropdownMenu.RadioItem value=""><span class="truncate">{machineLabel}</span></DropdownMenu.RadioItem>
        {#each organizations as organization (organization.organizationId)}
          <DropdownMenu.RadioItem value={organization.organizationId}>
            <span class="truncate">Organization · {organization.name}</span>
          </DropdownMenu.RadioItem>
        {/each}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
