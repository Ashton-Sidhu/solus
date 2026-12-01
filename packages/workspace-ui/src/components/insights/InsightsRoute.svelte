<script lang="ts">
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import InsightsPage from "./InsightsPage.svelte";
  import OrganizationInsights from "./organization/OrganizationInsights.svelte";

  /**
   * Insights has two scopes (docs/insights.md): This machine, the Run on host's own
   * `metrics.db`, and an organization's turns from Solus Cloud. Each mounts alone,
   * so one scope's reads, watches, and keys never run under the other.
   */
  let { params, paneId }: RouteSurfaceProps<"insights"> = $props();
</script>

{#if params.organizationId}
  <OrganizationInsights organizationId={params.organizationId} hostId={params.hostId ?? null} traceId={params.traceId ?? null} />
{:else}
  <InsightsPage {params} {paneId} />
{/if}
