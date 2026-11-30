import { continueHostAnswers } from "@solus/contracts/session-continuation";
import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import {
  answeredContinueHost,
  continueHostChoice,
} from "@solus-mobile/features/conversation/lib/session-continuation";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "../settings/components/SettingsSection";

/**
 * An agent's ask to continue its session on another host (port of T3
 * `HandoffRequestCard`, #44775): the person picks the host and continues, or
 * declines. The answer goes through `respondQuestion`; an answered card stays
 * as one line, "Continued on {host}" or "Stayed here", as on desktop and web.
 */
export function ContinueHostRequestCard(props: {
  readonly question: PendingQuestion;
  /** Set once the host recorded an answer. */
  readonly answers: Readonly<Record<string, string>> | undefined;
  readonly responding: boolean;
  readonly mayDrive: boolean;
  /** A prompt waits on this device: it would go to the host the session leaves. */
  readonly hasUnsentPrompts: boolean;
  readonly onAnswer: (answers: Record<string, string>) => void;
}) {
  const gt = useGT();
  const ask = props.question.continueHost;
  if (props.answers) {
    const answered = answeredContinueHost(ask, props.answers);
    return (
      <View className="mb-3 min-h-9 flex-row items-center gap-2 px-1">
        <SymbolView
          name={answered.kind === "chosen" ? "checkmark" : "minus"}
          size={13}
          tintColorClassName="text-foreground-muted"
          type="monochrome"
        />
        <Text className="flex-1 font-sans text-sm text-foreground-muted" numberOfLines={2}>
          {answered.kind === "chosen"
            ? gt("Continued on {host}", { host: answered.label })
            : gt("Stayed here")}
        </Text>
      </View>
    );
  }
  if (!ask) return null;
  return <PendingContinueHostCard {...props} ask={ask} />;
}

function PendingContinueHostCard(props: Parameters<typeof ContinueHostRequestCard>[0] & {
  readonly ask: NonNullable<PendingQuestion["continueHost"]>;
}) {
  const gt = useGT();
  const { ask } = props;
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = continueHostChoice(ask, picked);
  // One host that the agent's words matched: the card names it, with no list to pick from.
  const named = continueHostChoice(ask, null);
  const expired = props.question.expired !== undefined;
  const locked = props.responding || !props.mayDrive || expired;
  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="gap-1">
        <Text className="font-t3-bold text-base text-foreground">
          {named ? gt("Continue on {host}?", { host: named.label }) : gt("Continue on another host?")}
        </Text>
        {ask.reason ? (
          <Text className="font-sans text-sm text-foreground-muted">{ask.reason}</Text>
        ) : null}
      </View>
      {named === null && ask.targets.length > 0 ? (
        <SettingsSection>
          {ask.targets.map((target, index) => (
            <ListChoiceRow
              key={target.hostId}
              label={target.label}
              {...(target.reason === null ? {} : { description: target.reason })}
              selected={chosen?.hostId === target.hostId}
              separated={index > 0}
              disabled={locked || target.reason !== null}
              onPress={() => setPicked(target.hostId)}
            />
          ))}
        </SettingsSection>
      ) : null}
      <Button
        label={gt("Continue")}
        tone="primary"
        fullWidth
        loading={props.responding}
        disabled={locked || props.hasUnsentPrompts || chosen === null}
        onPress={() => {
          if (chosen) props.onAnswer(continueHostAnswers({ status: "chosen", hostId: chosen.hostId }));
        }}
      />
      <Button
        label={gt("Not now")}
        tone="text"
        disabled={locked}
        onPress={() => props.onAnswer(continueHostAnswers({ status: "declined" }))}
      />
    </View>
  );
}
