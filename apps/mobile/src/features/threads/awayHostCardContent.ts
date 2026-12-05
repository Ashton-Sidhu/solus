import {
  HOST_READINESS_ACTION_LABELS,
  hostReadinessCopy,
  isWaitingForHost,
  type HostReadinessAction,
  type HostReadinessState,
} from "@solus/client-core/host-readiness";
import {
  sessionCloudReadSource,
  sessionCloudReadView,
  type SessionCloudReadFailure,
  type SessionCloudReadStatus,
  type SessionCloudReadView,
} from "@solus/client-core/session-cloud-read";
import { awayHostCloudText, type AwayHostCloudRow } from "@solus/client-core/session-cloud-read-text";
import type { HostOperatingSystem } from "@solus/contracts/types";

export type AwayHostCloudAction = NonNullable<AwayHostCloudRow["action"]>;

const CLOUD_ACTION_LABELS = {
  retry: "Retry",
  "sign-in": "Sign in",
  "show-newer": "Show newer turns",
} satisfies Record<AwayHostCloudAction, string>;

export interface AwayHostCardContent {
  readonly title: string;
  readonly summary: string;
  readonly host: {
    readonly name: string;
    readonly os: HostOperatingSystem | null;
    readonly state: string;
    readonly action: { readonly kind: HostReadinessAction; readonly label: string } | null;
  };
  readonly cloud: {
    readonly state: string;
    readonly action: { readonly kind: AwayHostCloudAction; readonly label: string } | null;
  } | null;
  readonly primary: "host" | "cloud" | null;
  readonly failure: SessionCloudReadFailure | null;
}

export interface AwayHostCardModel {
  readonly content: AwayHostCardContent;
  readonly onHostAction: () => void;
  readonly onCloudAction: () => void;
}

export interface AwayHostCardInput {
  readonly hostLabel: string;
  readonly hostOs: HostOperatingSystem | null;
  readonly readiness: HostReadinessState;
  readonly isSignedIn: boolean;
  readonly cloudRead: SessionCloudReadStatus;
  readonly hasNewerRows: boolean;
  readonly messageCount: number;
  readonly now?: number;
}

export function awayHostCloudReadView(input: AwayHostCardInput): SessionCloudReadView {
  const source = sessionCloudReadSource({
    hasStarted: true,
    hasHostRows: false,
    isSignedIn: input.isSignedIn,
    runServerId: "",
    isRunHostAway: true,
    runTurn: undefined,
    cloud: null,
  });
  const { cloudRead } = input;
  const read = cloudRead.kind === "idle"
    ? null
    : {
        status: cloudRead.kind,
        failure: cloudRead.kind === "error" ? cloudRead.failure : null,
        hasNewerRows: input.hasNewerRows,
      };
  return sessionCloudReadView({ source, read, messageCount: input.messageCount, isTurnLive: false }) ?? { kind: "loading" };
}

export function awayHostCard(input: AwayHostCardInput): AwayHostCardContent {
  const view = awayHostCloudReadView(input);
  const text = awayHostCloudText(view, input.hostLabel);
  const copy = hostReadinessCopy(input.readiness, input.hostLabel, input.now);
  const isDialing = isWaitingForHost(input.readiness.readiness);
  const hostAction = !isDialing && copy.action
    ? { kind: copy.action, label: HOST_READINESS_ACTION_LABELS[copy.action] }
    : null;
  const cloudAction = text.cloud?.action
    ? { kind: text.cloud.action, label: CLOUD_ACTION_LABELS[text.cloud.action] }
    : null;
  const has = { host: hostAction !== null, cloud: cloudAction !== null };
  return {
    title: isDialing ? `Trying ${input.hostLabel} again…` : copy.headline,
    summary: text.summary,
    host: {
      name: input.hostLabel,
      os: input.hostOs,
      state: [copy.label, copy.detail].filter(Boolean).join(" · "),
      action: hostAction,
    },
    cloud: text.cloud ? { state: text.cloud.state, action: cloudAction } : null,
    primary: has[text.primary] ? text.primary : has.host ? "host" : has.cloud ? "cloud" : null,
    failure: view.kind === "error" ? view.failure : null,
  };
}
