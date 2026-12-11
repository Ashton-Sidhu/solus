import { msg, T, useGT, useMessages } from "gt-react-native";

import type { ReactNode } from "react";
import type { MessageResolver } from "../../i18n/messages";

import { Button } from "../../components/ui/Button";
import { formatDuration } from "@solus-mobile/lib/shared/orchestrationTimingCopy";
import { Platform, Pressable, ScrollView, Text as SystemText, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { Sheet } from "../../components/ui/Sheet";
import { ShimmeringWorkContent } from "./thread-work-log";
import { useVisibleSecondClock } from "./use-visible-second-clock";

type WorktreeSetupStageId = "fetch" | "checkout" | "submodules" | "setup-script" | "agent";

export const WORKTREE_SETUP_STAGE_ORDER: ReadonlyArray<WorktreeSetupStageId> = [
  "fetch",
  "checkout",
  "submodules",
  "setup-script",
  "agent",
];

export interface WorktreeSetupStage {
  readonly id: WorktreeSetupStageId;
  readonly status: "pending" | "running" | "done" | "skipped" | "warning" | "failed";
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly percent: number | null;
  readonly detail: string | null;
}

interface WorktreeSetupSnapshot {
  readonly phase: "running" | "done" | "failed" | "cancelled";
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly stages: ReadonlyArray<WorktreeSetupStage>;
  readonly error: string | null;
}

export interface WorktreeSetupCardProps {
  snapshot: WorktreeSetupSnapshot;
  turnStarted: boolean;
  onCancel: (() => void) | null;
  extraDetails?: ReactNode;
  onWorkLocally: (() => void) | null;
}

function elapsed(start: string | null, end: string | null, now: number, resolve: MessageResolver) {
  const duration = (end ? Date.parse(end) : now) - (start ? Date.parse(start) : NaN);
  return Number.isFinite(duration) ? formatDuration(Math.max(0, duration), resolve) : null;
}

const statusLabels = {
  pending: msg("pending", { $context: "setup stage status" }),
  running: msg("running", { $context: "setup stage status" }),
  done: msg("done", { $context: "setup stage status" }),
  skipped: msg("skipped", { $context: "setup stage status" }),
  failed: msg("failed", { $context: "setup stage status" }),
  warning: msg("warning", { $context: "setup stage status" }),
} as const satisfies Record<WorktreeSetupStage["status"], string>;

const stageLabels = {
  fetch: msg("Fetch base branch"),
  checkout: msg("Check out files"),
  submodules: msg("Init submodules"),
  "setup-script": msg("Run setup script"),
  agent: msg("Start agent"),
} as const satisfies Record<WorktreeSetupStage["id"], string>;

const icons: Record<WorktreeSetupStage["status"], AppSymbolName> = {
  pending: "circle",
  running: "clock",
  done: "checkmark",
  skipped: "minus",
  failed: "xmark",
  warning: "exclamationmark.triangle",
};

interface SetupDetailsControl {
  readonly detailsOpen: boolean;
  readonly onOpenDetails: () => void;
}

export function WorktreeSetupCard(props: WorktreeSetupCardProps & SetupDetailsControl) {
  if (worktreeSetupHandedOff(props)) {
    return setupWentWrong(props.snapshot) ? <WorktreeSetupSummaryRow {...props} /> : null;
  }
  return <WorktreeSetupHeaderCard {...props} />;
}

function WorktreeSetupHeaderCard(props: WorktreeSetupCardProps & SetupDetailsControl) {
  const { snapshot, detailsOpen } = props;
  const gt = useGT();
  const messages = useMessages();
  const running = snapshot.phase === "running";
  const now = useVisibleSecondClock(running);
  const failed =
    snapshot.phase === "failed" || snapshot.stages.some((stage) => stage.status === "failed");
  const label = running
    ? gt("Setting up worktree…")
    : snapshot.phase === "cancelled"
      ? gt("Worktree setup cancelled")
      : snapshot.phase === "failed"
        ? gt("Worktree setup failed")
        : failed
          ? gt("Setup script failed")
          : gt("Worktree ready");

  return (
    <View accessibilityLabel={gt("Worktree setup")} className="py-1">
      <View className="min-h-11 flex-row items-center gap-2 border-b border-border px-1">
        <HeaderLabel label={label} active={running && !detailsOpen} failed={failed} />
        <SystemText
          className="text-2xs text-foreground-secondary"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {elapsed(snapshot.startedAt, snapshot.endedAt, now, messages)}
        </SystemText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Worktree setup details")}
          accessibilityState={{ expanded: detailsOpen }}
          onPress={props.onOpenDetails}
          className="min-h-11 max-w-[55%] justify-center px-2"
        >
          <View className="flex-row items-center gap-1">
            {failed ? (
              <SymbolView
                name="exclamationmark.circle"
                size={12}
                tintColorClassName="accent-danger-foreground"
              />
            ) : null}
            <Text numberOfLines={1} className="shrink text-2xs text-foreground-secondary">
              <T>Details</T>
            </Text>
            <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
          </View>
        </Pressable>
      </View>
      <View className="pt-1 pb-2">
        {snapshot.stages
          .filter((stage) => stage.id !== "agent")
          .map((stage) => (
            <StageRow
              key={stage.id}
              stage={stage}
              now={now}
              compact
              animate={!detailsOpen}
            />
          ))}
      </View>
    </View>
  );
}

export function worktreeSetupHandedOff(props: WorktreeSetupCardProps): boolean {
  return (
    props.turnStarted &&
    props.snapshot.stages.some((stage) => stage.id === "agent" && stage.status === "done")
  );
}

export function WorktreeSetupFoldChip(props: WorktreeSetupCardProps & SetupDetailsControl) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Background setup is still running. Show setup progress.")}
      onPress={props.onOpenDetails}
      hitSlop={8}
      className="ml-2 min-w-0 max-w-[55%] flex-row items-center gap-1 rounded-full border border-border px-2 py-1 active:opacity-70"
    >
      <AppActivityIndicator
        size={Platform.OS === "android" ? 12 : "small"}
        colorClassName="accent-icon-muted"
        style={{
          width: 12,
          height: 12,
          transform: Platform.OS === "android" ? undefined : [{ scale: 0.65 }],
        }}
      />
      <Text numberOfLines={1} className="shrink text-2xs text-foreground-secondary">
        <T>Background setup</T>
      </Text>
    </Pressable>
  );
}

function setupWentWrong(snapshot: WorktreeSetupSnapshot): boolean {
  return (
    snapshot.phase === "failed" ||
    snapshot.phase === "cancelled" ||
    (snapshot.phase === "done" &&
      snapshot.stages.some((stage) => stage.id === "setup-script" && stage.status === "failed"))
  );
}

function WorktreeSetupSummaryRow(props: WorktreeSetupCardProps & SetupDetailsControl) {
  const { snapshot } = props;
  const gt = useGT();
  const messages = useMessages();
  const now = useVisibleSecondClock(false);
  const label =
    snapshot.phase === "failed"
      ? gt("Worktree setup failed")
      : snapshot.phase === "cancelled"
        ? gt("Worktree setup cancelled")
        : gt("Worktree ready, setup script failed");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("{label}. Show setup details.", { label })}
      onPress={props.onOpenDetails}
      className="mb-1 min-h-8 flex-row items-center px-1 active:opacity-70"
      style={{ columnGap: 8 }}
    >
      <View className="w-6 items-center">
        <SymbolView name="xmark" size={14} tintColorClassName="accent-danger-foreground" />
      </View>
      <Text numberOfLines={1} className="flex-1 text-sm text-danger-foreground">
        {label}
      </Text>
      <SystemText
        className="text-2xs text-foreground-secondary"
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {elapsed(snapshot.startedAt, snapshot.endedAt, now, messages)}
      </SystemText>
      <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}

export function WorktreeSetupDetails(
  props: WorktreeSetupCardProps & { readonly onClose: () => void },
) {
  const now = useVisibleSecondClock(props.snapshot.phase === "running");
  return <SetupDetailsSheet {...props} now={now} />;
}


function HeaderLabel({
  label,
  active,
  failed = false,
}: {
  label: string;
  active: boolean;
  failed?: boolean;
}) {
  return active ? (
    <ShimmeringWorkContent
      icon="clock"
      iconSubtleColor="transparent"
      label={label}
      showIcon={false}
    />
  ) : (
    <Text
      numberOfLines={1}
      className={
        failed
          ? "flex-1 text-sm text-danger-foreground"
          : "flex-1 text-sm text-foreground-secondary"
      }
      style={{ fontVariant: ["tabular-nums"] }}
    >
      {label}
    </Text>
  );
}

function SetupDetailsSheet({
  snapshot,
  turnStarted,
  onCancel,
  extraDetails,
  onWorkLocally,
  onClose,
  now,
}: WorktreeSetupCardProps & { onClose: () => void; now: number }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const canCancel = snapshot.phase === "running" && !turnStarted;
  return (
    <Sheet title={gt("Worktree setup")} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        bounces={false}
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: Math.max(20, insets.bottom),
        }}
      >
        {snapshot.stages
          .filter((stage) => stage.id !== "agent")
          .map((stage) => (
            <StageRow key={stage.id} stage={stage} now={now} />
          ))}
        {snapshot.phase === "failed" && snapshot.error ? (
          <Text selectable className="ml-8 mt-2 text-xs text-danger-foreground">
            {snapshot.error}
          </Text>
        ) : null}
        {extraDetails}
        {canCancel && onCancel ? (
          <View className="mt-3 flex-row items-center justify-end gap-4 border-t border-border pt-1">
            <Button
              label={gt("Cancel setup")}
              tone="danger"
              accessibilityLabel={gt("Cancel worktree setup")}
              onPress={() => {
                onClose();
                onCancel();
              }}
            />
            {onWorkLocally ? (
              <Button
                label={gt("Work locally")}
                tone="secondary"
                onPress={() => {
                  onClose();
                  onWorkLocally();
                }}
              />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

function StageRow({
  stage,
  now,
  compact = false,
  animate = true,
}: {
  stage: WorktreeSetupStage;
  now: number;
  compact?: boolean;
  animate?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const label = m(stageLabels[stage.id]);
  const detail =
    stage.status === "pending"
      ? null
      : stage.status === "skipped"
        ? (stage.detail ?? m(statusLabels.skipped))
        : stage.id === "checkout" && stage.status === "running" && stage.percent !== null
          ? `${stage.percent}%`
          : stage.detail;
  return (
    <View
      accessibilityLabel={gt("{label}, {status}", { label, status: m(statusLabels[stage.status]) })}
      className={compact ? "min-h-8 flex-row items-center" : "min-h-11 flex-row items-center"}
      style={{ columnGap: 8, opacity: stage.status === "pending" ? 0.4 : 1 }}
    >
      <View className="w-6 items-center">
        {stage.status === "running" && animate ? (
          <AppActivityIndicator
            size="small"
            colorClassName="accent-icon-muted"
            style={{ transform: [{ scale: 0.75 }] }}
          />
        ) : (
          <SymbolView
            name={icons[stage.status]}
            size={14}
            tintColorClassName={
              stage.status === "failed"
                ? "accent-danger-foreground"
                : stage.status === "warning"
                  ? "accent-warning-foreground"
                  : "accent-icon-muted"
            }
          />
        )}
      </View>
      {stage.status === "running" && animate ? (
        <ShimmeringWorkContent
          icon="clock"
          iconSubtleColor="transparent"
          label={label}
          showIcon={false}
        />
      ) : (
        <Text
          numberOfLines={1}
          className={
            stage.status === "failed"
              ? "flex-1 text-sm text-danger-foreground"
              : "flex-1 text-sm text-foreground-secondary"
          }
        >
          {label}
        </Text>
      )}
      {detail ? (
        <Text numberOfLines={1} className="max-w-[25%] shrink text-2xs text-foreground-secondary">
          {detail}
        </Text>
      ) : null}
      {stage.status !== "pending" && stage.status !== "skipped" ? (
        <SystemText
          className="text-2xs text-foreground-secondary"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {elapsed(stage.startedAt, stage.endedAt, now, m)}
        </SystemText>
      ) : null}
    </View>
  );
}
