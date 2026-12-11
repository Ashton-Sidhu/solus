import { PROVIDER_NAMES } from "@solus/client-core/provider-startup";
import type { AgentId } from "@solus/contracts/types";
import { formatDuration } from "@solus-mobile/lib/shared/orchestrationTimingCopy";
import { msg, T, useMessages, Var } from "gt-react-native";
import { Text as SystemText, View } from "react-native";

import { ProviderIcon } from "../../../components/ProviderIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { DotMatrix } from "../../../components/ui/DotMatrix";
import { cn } from "../../../lib/cn";
import { STATE_GLYPHS } from "../state-marks";
import { useVisibleSecondClock } from "../use-visible-second-clock";
import {
  isWorkAgentActive,
  type WorkAgent,
  type WorkAgentStatus,
  workAgentsElapsedMs,
} from "./work-agent";

const STATUS_LABEL = {
  pending: msg("Working", { $context: "agent status" }),
  running: msg("Working", { $context: "agent status" }),
  waiting: msg("Waiting", { $context: "agent status" }),
  completed: msg("Completed", { $context: "agent status" }),
  failed: msg("Failed", { $context: "agent status" }),
  interrupted: msg("Interrupted", { $context: "agent status" }),
} as const satisfies Record<WorkAgentStatus, string>;

export function WorkAgentStatusMark(props: { readonly status: WorkAgentStatus }) {
  if (isWorkAgentActive(props.status)) {
    return (
      <View accessible={false} importantForAccessibility="no-hide-descendants">
        <DotMatrix
          mark={props.status === "pending" ? "starting" : "working"}
          dotClassName="bg-adaptive-slate-600-400"
        />
      </View>
    );
  }
  const glyph = STATE_GLYPHS[props.status === "failed" ? "failed" : "done"];
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      <SymbolView
        name={glyph.icon}
        size={13}
        tintColorClassName={glyph.iconTintClassName}
        type="monochrome"
        weight="bold"
      />
    </View>
  );
}

export function WorkAgentElapsed(props: { readonly agents: ReadonlyArray<WorkAgent> }) {
  const isLive = props.agents.some((agent) => isWorkAgentActive(agent.status));
  const nowMs = useVisibleSecondClock(isLive);
  const messages = useMessages();
  const elapsedMs = workAgentsElapsedMs(props.agents, nowMs);
  return elapsedMs === null ? null : (
    <SystemText
      className="shrink-0 text-xs text-foreground-muted"
      style={{ fontVariant: ["tabular-nums"] }}
    >
      {formatDuration(elapsedMs, messages)}
    </SystemText>
  );
}

export function WorkAgentProviderIcon(props: {
  readonly provider: AgentId | null;
  readonly size: number;
}) {
  return props.provider === null ? (
    <SymbolView name="robot" size={props.size - 2} tintColorClassName="accent-icon-muted" />
  ) : (
    <ProviderIcon
      provider={props.provider === "claude-code" ? "claudeAgent" : props.provider}
      size={props.size}
    />
  );
}

export function WorkAgentLine(props: {
  readonly agent: WorkAgent;
  readonly hostName: string | null;
  readonly canOpen: boolean;
}) {
  const { agent } = props;
  const messages = useMessages();
  const metadata = [
    agent.provider === null ? null : PROVIDER_NAMES[agent.provider],
    agent.model?.trim(),
    agent.effort,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View className="flex-row gap-3">
      <View className="h-5 w-4 items-center justify-center">
        <WorkAgentStatusMark status={agent.status} />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <View className="min-h-5 flex-row items-center gap-2">
          <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
            <Text
              accessibilityLabel={`${agent.title}, ${messages(STATUS_LABEL[agent.status])}`}
              numberOfLines={1}
              className="min-w-0 shrink font-t3-medium text-sm text-foreground"
            >
              {agent.title}
            </Text>
            {props.hostName !== null ? (
              <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
                <T>
                  on <Var>{props.hostName}</Var>
                </T>
              </Text>
            ) : null}
          </View>
          <WorkAgentElapsed agents={[agent]} />
          {props.canOpen ? (
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-subtle" />
          ) : null}
        </View>
        <View className="min-w-0 flex-row items-center gap-1.5">
          <WorkAgentProviderIcon provider={agent.provider} size={12} />
          {metadata ? (
            <Text className="min-w-0 shrink text-xs text-foreground-muted" numberOfLines={1}>
              {metadata}
            </Text>
          ) : null}
        </View>
        {agent.detail ? (
          <Text
            numberOfLines={3}
            className={cn(
              "text-xs text-foreground-muted",
              agent.status === "failed" && "text-danger-foreground",
            )}
          >
            {agent.detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
