<script lang="ts">
  import { getWorkspaceContext } from "../../contexts";
  import { plainDetail, type AgentLinkStatus } from "./lib/agent-link";
  import { subagentDetail } from "./lib/subagent-card";
  import type { SubagentRow } from "./lib/subagent-group";
  import type { SubagentOwner } from "./lib/subagent-owner";
  import type { Message } from "@solus/contracts/types";
  import AgentLinkRow from "./AgentLinkRow.svelte";

  interface Props {
    row: SubagentRow;
    message: Message;
    owner: SubagentOwner | undefined;
    link: AgentLinkStatus;
    elapsed: string;
  }
  let { row, message, owner, link, elapsed }: Props = $props();

  const session = getWorkspaceContext();
  const router = session.router;

  const shown = $derived(router.companionSurface?.name === "subagent" ? router.companionSurface.params : null);
  const isOpen = $derived(
    !!shown && shown.sessionId === owner?.sessionId
      && (shown.toolId !== undefined ? shown.toolId === message.toolId : shown.messageId === message.id),
  );
</script>

<AgentLinkRow
  provider={row.provider}
  {link}
  title={row.name}
  detail={plainDetail(subagentDetail(row))}
  hint={[row.modelLabel, row.effortLabel].filter(Boolean).join(" · ")}
  {elapsed}
  open={isOpen}
  ariaLabel={`Open ${row.name}`}
  data-testid="subagent-card"
  data-state={link.standing}
  onOpen={() => { if (owner) session.openSubagent(owner, message); }}
/>
