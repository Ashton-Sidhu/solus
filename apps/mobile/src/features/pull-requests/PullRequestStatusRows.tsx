import { parsePullRequestAnchor } from "@solus-mobile/lib/shared/pullRequestAnchor";
import { hasMergeConflicts } from "@solus-mobile/features/prs/lib/pull-request-permissions";
import { useNavigation } from "@react-navigation/native";
import Animated from "react-native-reanimated";
import { PR_ROW_LAYOUT, PR_DISCLOSURE_ENTER, PR_ROW_EXIT } from "./pullRequestAnimations";
import { T, useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { PullRequestAvatar } from "./PullRequestPresentation";
import { PullRequestCardRow } from "./PullRequestControls";
import { PullRequestAgentRow } from "./PullRequestAgentRow";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import { PR_ACTION_ICONS, pullRequestActionLabel } from "./pullRequestActions";
import {
  checkKind,
  checkStatus,
  isFailingCheck,
  pullRequestBranchSummary,
  pullRequestChecksSummary,
  pullRequestReviewSummary,
  pullRequestStatus,
  type CheckKind,
} from "./pullRequestStatus";
import type { PullRequestScreen } from "./usePullRequestAction";
import { usePullRequestAgentActions } from "./usePullRequestAgentActions";

type RowProps = { readonly screen: PullRequestScreen };
const CHECK_PRIORITY: Record<CheckKind, number> = {
  failure: 0,
  "action-required": 1,
  pending: 2,
  cancelled: 3,
  neutral: 4,
  skipped: 5,
  success: 6,
};

export function PullRequestStatusMenu({ screen }: RowProps) {
  const { action, permissions } = screen;
  const pr = screen.detail.overview.pullRequest;
  const actions = action.running === null ? permissions.lifecycle : [];
  const gt = useGT();
  const m = useMessages();
  const status = pullRequestStatus({ state: pr.state, isDraft: pr.draft }, m);
  const trigger = (
    <Pressable
      accessibilityRole={actions.length ? "button" : undefined}
      accessibilityLabel={gt("Pull request status, {status}", { status: status.label })}
      disabled={!actions.length}
      className="min-h-8 flex-row items-center gap-1.5 active:opacity-70"
    >
      <SymbolView name={status.icon} size={14} tintColorClassName={status.tint} />
      <Text className={`text-xs font-t3-medium ${status.text}`}>{status.label}</Text>
      {actions.length ? (
        <SymbolView name="chevron.down" size={9} tintColorClassName="accent-icon-muted" />
      ) : null}
    </Pressable>
  );
  if (!actions.length) return trigger;
  return (
    <Menu
      title={gt("Pull request status")}
      actions={actions.map((id) => ({
        id,
        title: pullRequestActionLabel(id, m),
        image: PR_ACTION_ICONS[id],
        attributes: { destructive: id === "close" },
      }))}
      onPressAction={({ nativeEvent }) => {
        const selected = actions.find((id) => id === nativeEvent.event);
        if (!selected) return;
        if (selected === "close") action.confirmClose();
        else void action.perform(selected);
      }}
    >
      {trigger}
    </Menu>
  );
}

export function PullRequestChecksRow({ screen }: RowProps) {
  const { params, detail, action } = screen;
  const pr = detail.overview.pullRequest;
  const linked = parsePullRequestAnchor(params.navigationUrl)?.kind === "checks";
  const [expanded, setExpanded] = useState(linked);
  const [seenNavigation, setSeenNavigation] = useState(params.navigationId);
  if (params.navigationId !== seenNavigation) {
    setSeenNavigation(params.navigationId);
    if (linked) setExpanded(true);
  }
  const gt = useGT();
  const m = useMessages();
  const checks = useMemo(
    () =>
      [...(detail.checks?.required ?? []), ...(detail.checks?.optional ?? [])].sort(
        (a, b) => CHECK_PRIORITY[checkKind(a)] - CHECK_PRIORITY[checkKind(b)],
      ),
    [detail.checks],
  );
  const waiting = detail.workflowRuns?.runs.length ?? 0;
  const reading = detail.checks === null && (detail.reading?.includes("checks") ?? false);
  const failed = detail.checks === null && detail.missing.includes("checks");
  const summary = pullRequestChecksSummary(checks, waiting, m);
  const canApprove = action.available("approve-workflows");
  const [seenApproval, setSeenApproval] = useState(false);
  if (canApprove !== seenApproval) {
    setSeenApproval(canApprove);
    if (canApprove) setExpanded(true);
  }
  return (
    <Animated.View layout={PR_ROW_LAYOUT}>
      <PullRequestCardRow
        title={
          reading
            ? gt("Reading checks…")
            : failed
              ? gt("Couldn't read checks")
              : summary.title
        }
        icon={reading ? "clock" : failed ? "exclamationmark.circle" : summary.icon}
        tint={reading || failed ? "accent-icon-muted" : summary.tint}
        value={reading || failed ? undefined : summary.count}
        compact
        accessibilityLabel={gt("Checks, {summary}", { summary: summary.label })}
        expanded={expanded}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded ? (
        <Animated.View
          layout={PR_ROW_LAYOUT}
          entering={PR_DISCLOSURE_ENTER}
          exiting={PR_ROW_EXIT}
          className="pl-8"
        >
          {pr.state === "open" && checks.some(isFailingCheck) ? (
            <PullRequestAgentRow
              pr={pr}
              params={params}
              task="feedback"
              title={gt("Fix failing checks")}
            />
          ) : null}
          {canApprove ? (
            <PullRequestCardRow
              title={gt("Approve workflows")}
              icon="checkmark"
              detail={gt(
                "{count, plural, one {{count} waiting for approval} other {{count} waiting for approval}}",
                { count: waiting },
              )}
              onPress={() =>
                action.confirm(
                  "approve-workflows",
                  gt("Approve workflows"),
                  gt(
                    "Allow this pull request''s workflows to run? Review the workflow changes first.",
                  ),
                )
              }
            />
          ) : null}
          {checks.map((check) => {
            const status = checkStatus(checkKind(check), m);
            const url = check.detailsUrl;
            return (
              <PullRequestCardRow
                key={check.id}
                title={check.name}
                icon={status.icon}
                tint={status.tint}
                accessibilityLabel={gt("{name}, {status}", { name: check.name, status: status.label })}
                detail={check.description ?? check.appName ?? undefined}
                onPress={url ? () => void tryOpenExternalUrl(url, "pull-request") : undefined}
              />
            );
          })}
          {!checks.length && !reading ? (
            <Text className="px-4 py-3 text-xs text-foreground-muted">
              <T>No checks reported.</T>
            </Text>
          ) : null}
          <PullRequestCardRow
            title={gt("Open checks on GitHub")}
            icon="arrow.up.right"
            onPress={() => void tryOpenExternalUrl(`${pr.url}/checks`, "pull-request")}
          />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

export function PullRequestBranchRow({ screen }: RowProps) {
  const { params, detail } = screen;
  const pr = detail.overview.pullRequest;
  const agent = usePullRequestAgentActions(params, pr);
  const gt = useGT();
  const m = useMessages();
  const conflicting = hasMergeConflicts(pr);
  const clean = !conflicting && pr.mergeable === true;
  const behind = pr.mergeStateStatus === "behind";
  const canResolve = agent.canAsk && conflicting;
  const summary = pullRequestBranchSummary(pr, m);
  const row = (
    <PullRequestCardRow
      title={
        conflicting
          ? gt("Conflicts with {branch}", { branch: pr.baseRef })
          : clean
            ? gt("No conflicts with {branch}", { branch: pr.baseRef })
            : gt("Branch", { $context: "git branch" })
      }
      icon={
        conflicting ? PullRequestGlyph.conflicting : clean ? "checkmark.circle" : "arrow.branch"
      }
      tint={
        conflicting
          ? "accent-danger-foreground"
          : clean
            ? "accent-adaptive-emerald-600-400"
            : undefined
      }
      value={conflicting || (clean && !behind) ? undefined : summary}
      compact
      menu={canResolve}
      accessibilityLabel={gt("Branch, {summary}", { summary })}
    />
  );
  if (!canResolve) return row;
  return (
    <Menu
      title={gt("Branch", { $context: "git branch" })}
      actions={[agent.menuAction("conflicts")]}
      onPressAction={({ nativeEvent }) => agent.select(nativeEvent.event)}
    >
      {row}
    </Menu>
  );
}

export function PullRequestReviewersRow({ screen }: RowProps) {
  const { params, detail, permissions } = screen;
  const pr = detail.overview.pullRequest;
  const [expanded, setExpanded] = useState(false);
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { reviewers, commits } = detail.overview;
  const summary = useMemo(
    () => pullRequestReviewSummary(reviewers, detail.comments, commits, m),
    [reviewers, detail.comments, commits, m],
  );
  return (
    <Animated.View layout={PR_ROW_LAYOUT}>
      <PullRequestCardRow
        title={summary.title}
        icon={summary.icon}
        tint={summary.tint}
        value={summary.count}
        compact
        expanded={expanded}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded ? (
        <Animated.View
          layout={PR_ROW_LAYOUT}
          entering={PR_DISCLOSURE_ENTER}
          exiting={PR_ROW_EXIT}
          className="pl-8"
        >
          {summary.reviews.map((review) => (
            <View
              key={review.id}
              accessibilityLabel={`${review.login || gt("Unknown reviewer")}, ${
                review.reviewState === "APPROVED"
                  ? review.outdated
                    ? gt("Approved before the latest commit")
                    : gt("Approved", { $context: "review state" })
                  : review.reviewState === "CHANGES_REQUESTED"
                    ? gt("Changes requested")
                    : gt("Commented", { $context: "review state" })
              }`}
              className="min-h-14 flex-row items-center gap-3 px-4 py-2"
            >
              <SymbolView
                name={
                  review.reviewState === "APPROVED"
                    ? "checkmark"
                    : review.reviewState === "CHANGES_REQUESTED"
                      ? "plusminus"
                      : "bubble.left"
                }
                size={18}
                tintColorClassName={
                  review.reviewState === "APPROVED" && !review.outdated
                    ? "accent-adaptive-emerald-600-400"
                    : review.reviewState === "CHANGES_REQUESTED"
                      ? "accent-danger-foreground"
                      : "accent-icon-muted"
                }
              />
              <PullRequestAvatar
                actor={{ login: review.login, avatarUrl: review.avatarUrl }}
                size={32}
              />
              <Text className="min-w-0 flex-1 text-sm font-t3-medium" numberOfLines={1}>
                {review.login || gt("Unknown reviewer")}
              </Text>
              {review.outdated ? (
                <Text className="shrink-0 text-sm text-foreground-muted">{gt("Outdated")}</Text>
              ) : null}
            </View>
          ))}
          {reviewers
            .filter((reviewer) => !summary.reviews.some((review) => review.login === reviewer.login))
            .map((reviewer) => (
              <View
                key={reviewer.login}
                accessibilityLabel={gt("{login}, Review requested", { login: reviewer.login })}
                className="min-h-14 flex-row items-center gap-3 px-4 py-2"
              >
                <SymbolView name="clock" size={18} tintColorClassName="accent-icon-muted" />
                <PullRequestAvatar
                  actor={{ login: reviewer.login, avatarUrl: reviewer.avatarUrl ?? null }}
                  size={32}
                />
                <Text className="min-w-0 flex-1 text-sm font-t3-medium" numberOfLines={1}>
                  {reviewer.login}
                </Text>
              </View>
            ))}
          {permissions.canRequestReviewers ? (
            <PullRequestCardRow
              title={gt("Request review")}
              icon="person.badge.plus"
              onPress={() => navigation.navigate("PullRequestReviewers", params)}
            />
          ) : (
            <PullRequestCardRow
              title={gt("View reviewers on GitHub")}
              icon="arrow.up.right"
              onPress={() => void tryOpenExternalUrl(pr.url, "pull-request")}
            />
          )}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
