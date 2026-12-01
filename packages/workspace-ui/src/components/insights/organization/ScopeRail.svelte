<script lang="ts">
  import type { OwnedOrganization } from "../lib/organization-insights";

  /**
   * Which turns Insights reads: This machine (the Run on host's own record), or an
   * organization this person owns. Saved questions query one machine's record, so
   * in an organization's scope they are only named, with the way back to them.
   */
  interface Props {
    organizations: OwnedOrganization[];
    currentOrganizationId: string;
    onMachine: () => void;
    onOrganization: (organizationId: string) => void;
  }

  let { organizations, currentOrganizationId, onMachine, onOrganization }: Props = $props();
</script>

<nav class="flex w-44 shrink-0 flex-col gap-0.5 pt-17" aria-label="Insights scope">
  <h2 class="px-2.5 pb-1.5 text-[12px] leading-4 font-normal text-muted-foreground">Scope</h2>
  <button
    type="button"
    class="flex h-8 shrink-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] leading-4 text-(--solus-text-secondary) outline-none hover:bg-(--wash-1) focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
    onclick={onMachine}
  >
    <span class="flex w-4 shrink-0 justify-center"><span class="h-1.75 w-2.5 shrink-0 rounded-[2px] border-[1.5px] border-muted-foreground"></span></span>
    This machine
  </button>
  {#each organizations as organization (organization.organizationId)}
    {@const current = organization.organizationId === currentOrganizationId}
    <button
      type="button"
      class={[
        "flex h-8 min-w-0 shrink-0 cursor-pointer items-center gap-2.5 overflow-hidden rounded-md px-2.5 text-left text-[13px] leading-4 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10",
        current ? "bg-(--wash-3) font-medium text-foreground" : "text-(--solus-text-secondary) hover:bg-(--wash-1)",
      ]}
      aria-current={current ? "page" : undefined}
      onclick={() => onOrganization(organization.organizationId)}
    >
      <span class="flex w-4 shrink-0 justify-center">
        <span
          class={[
            "flex size-4 shrink-0 items-center justify-center rounded-[4px] text-[10px] leading-3 font-semibold",
            current ? "bg-foreground text-background" : "bg-(--wash-3) text-(--solus-text-secondary)",
          ]}
          aria-hidden="true">{(organization.name.trim()[0] ?? "?").toUpperCase()}</span
        >
      </span>
      <span class="truncate">{organization.name}</span>
    </button>
  {/each}
  <h2 class="px-2.5 pt-5.5 pb-1.5 text-[12px] leading-4 font-normal text-muted-foreground">Saved questions</h2>
  <p class="px-2.5 text-[12px] leading-4.5 text-muted-foreground">They query one machine’s metrics. Choose This machine to use them.</p>
</nav>
