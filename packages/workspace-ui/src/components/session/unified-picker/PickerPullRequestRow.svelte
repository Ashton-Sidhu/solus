<script lang="ts">
  import { BitsConfig } from "bits-ui";
  import { getPullRequestsContext } from "../../../contexts";
  import { getPopoverLayer } from "../../popoverLayer.svelte";
  import PrListRow from "../../prs/PrListRow.svelte";
  import { prRow } from "../../prs/lib/prs-list-view";
  import type { FoundPullRequest } from "./lib/picker-records";

  interface Props {
    found: FoundPullRequest;
    rowKey: string;
    selected: boolean;
    onSelect: () => void;
  }
  let { found, rowKey, selected, onSelect }: Props = $props();

  const pullRequests = getPullRequestsContext();
  const layer = getPopoverLayer();
  const stored = $derived(
    pullRequests.projects.at(found.serverId, found.projectRoot)?.prFor(found.pullRequest.number) ?? null,
  );
  const row = $derived(prRow(stored ?? found.pullRequest, { isMine: () => false }, Date.now(), null, rowKey, found.projectLabel));
</script>

<BitsConfig defaultPortalTo={layer.el ?? undefined}>
  <PrListRow
    {row}
    {stored}
    {selected}
    leading={titleInset}
    breakdown={stored?.changeBreakdown}
    onWantBreakdown={() => void stored?.loadChangedFiles().catch(() => {})}
    checksSummary={stored?.checks}
    checksLoadFailed={stored?.checksLoadFailed ?? false}
    headSha={stored?.headSha ?? found.pullRequest.headSha}
    onWantChecks={() => void stored?.loadChecks().catch(() => {})}
    {onSelect}
  />
</BitsConfig>

{#snippet titleInset()}
  <span class="w-[1.375rem] shrink-0" aria-hidden="true"></span>
{/snippet}
