import { continueHostAnswers } from "@solus/contracts/session-continuation";
import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import {
  answeredContinueHost,
  continueHostChoice,
} from "@solus-mobile/features/conversation/lib/session-continuation";
import { T, useGT } from "gt-react-native";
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
 * as one line.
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
            ? gt("Continue on another host · {host}", { host: answered.label })
            : gt("Continue on another host · Not now")}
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
  const expired = props.question.expired !== undefined;
  const locked = props.responding || !props.mayDrive || expired;
  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="gap-1">
        <Text className="font-t3-bold text-base text-foreground">
          <T>Continue this session on another host?</T>
        </Text>
        {ask.reason ? (
          <Text className="font-sans text-sm text-foreground-secondary">{ask.reason}</Text>
        ) : null}
        <Text className="font-sans text-xs text-foreground-muted">
          {props.hasUnsentPrompts
            ? gt("A message is still waiting to send from this device. Send or discard it first.")
            : ask.targets.length === 0
              ? gt("This host reaches no other host.")
              : gt("The conversation and the code go with it, including changes you have not committed.")}
        </Text>
      </View>
      {!props.mayDrive ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>Only someone who can send prompts in this session can continue it or decline.</T>
        </Text>
      ) : null}
      {ask.targets.length > 0 ? (
        <SettingsSection title={gt("Host")}>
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
