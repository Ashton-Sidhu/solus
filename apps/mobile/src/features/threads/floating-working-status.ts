import type { ThreadGoal } from "@solus/contracts/types";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export type HostConnectionPhase = "connected" | "connecting" | "offline";

export interface FloatingStatusAction {
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}

export type FloatingWorkingStatus =
  | { readonly kind: "result"; readonly label: string; readonly onPress: () => void }
  | {
      readonly kind: "child-input";
      readonly label: string;
      readonly accessibilityLabel: string;
      readonly onPress: () => void;
    }
  | {
      readonly kind: "stop";
      readonly label: string;
      readonly unresponsive: boolean;
      readonly action: FloatingStatusAction | null;
    }
  | {
      readonly kind: "goal";
      readonly label: string;
      readonly accessibilityLabel: string;
      readonly actions: ReadonlyArray<FloatingStatusAction>;
    }
  | {
      readonly kind: "settled";
      readonly label: string;
      readonly action: FloatingStatusAction;
    }
  | { readonly kind: "extension"; readonly label: string; readonly onPress: () => void }
  | { readonly kind: "preparing"; readonly label: string }
  | {
      readonly kind: "connection";
      readonly label: string;
      readonly onPress: () => void;
    };

export function connectionFloatingStatus(
  input: {
    readonly connectionState: HostConnectionPhase;
    readonly onReconnect: () => void;
  },
  resolve: MessageResolver = m,
): FloatingWorkingStatus | null {
  const unavailable = (label: string): FloatingWorkingStatus => ({
    kind: "connection",
    label,
    onPress: input.onReconnect,
  });

  switch (input.connectionState) {
    case "offline":
      return unavailable(resolve(msg("You are offline")));
    case "connecting":
    case "connected":
      return null;
  }
}

const GOAL_TITLES = {
  active: msg("Pursuing goal"),
  paused: msg("Goal paused"),
  blocked: msg("Goal blocked"),
  usageLimited: msg("Goal hit a usage limit"),
  budgetLimited: msg("Goal reached its token budget"),
  complete: msg("Goal complete"),
} satisfies Record<ThreadGoal["status"], string>;

export function goalFloatingTitle(goal: ThreadGoal, resolve: MessageResolver = m): string {
  return goal.status === "active" ? resolve(msg("Goal set")) : resolve(GOAL_TITLES[goal.status]);
}

export function goalCanResume(goal: ThreadGoal): boolean {
  return goal.status !== "active" && goal.status !== "complete";
}
