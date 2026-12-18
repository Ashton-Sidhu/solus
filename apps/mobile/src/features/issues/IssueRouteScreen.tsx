import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { taskAssignees } from "@solus-mobile/features/issues/lib/issue-list";
import { assigneeKey } from "@solus-mobile/features/issues/lib/issue-selection";
import {
  commentAuthor,
  issuePullRequests,
  issueTimeline,
  repositoryOfIssue,
  type IssueAccess,
} from "@solus-mobile/features/issues/lib/issue-view";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import type { TaskProviderEvent, TaskProviderPullRequest } from "@solus/contracts/task-data";
import type {
  IssueColumn,
  IssueComment,
  IssueCommentAudience,
  IssueSummary,
} from "@solus/contracts/task-types";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { memo, useRef, useState } from "react";
import { Platform, Pressable, Share, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from "react-native-reanimated";

import { useComposerBottomInset } from "../../components/ComposerSurface";
import { RelativeTime } from "../../components/RelativeTime";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { ANDROID_READING_MAX_WIDTH, CHAT_CONTENT_MAX_WIDTH } from "../../lib/layout";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { deriveBottomControlInsets, type NativeLayoutMetrics } from "../../lib/reserved-regions";
import { relativeTime } from "../../lib/time";
import { NativeLayoutObserver } from "../../native/NativeLayoutObserver";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType, useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { solus } from "../../runtime";
import { useCopyReferenceTarget } from "../keyboard/copyReferenceTarget";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { useAndroidWorkspaceBack } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { PullRequestDescription } from "../pull-requests/PullRequestDescription";
import {
  PullRequestMarkdown,
  PullRequestMarkdownRepository,
} from "../pull-requests/PullRequestMarkdown";
import { PullRequestAvatar } from "../pull-requests/PullRequestPresentation";
import { PullRequestSectionHeading } from "../pull-requests/PullRequestSectionHeading";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { useOpenThread } from "../threads/thread-inspector-navigation";
import { IssueCommentComposer } from "./IssueCommentComposer";
import { issueOf, issueParamsKey, type IssueParams } from "./issueParams";
import {
  IssueLabelPill,
  issueActor,
  issueCommandError,
  issueStatus,
  useHostConnected,
  useIssueAccess,
  useIssueFolderPath,
} from "./issuePresentation";

const namedActor = (login: string | null) =>
  login === null ? null : { login, name: null, avatarUrl: null };

function IssueStateControl(props: {
  readonly task: IssueSummary;
  readonly columns: readonly IssueColumn[];
  readonly busy: boolean;
  readonly onMove: (columnId: string) => void;
}) {
  const gt = useGT();
  const status = issueStatus(props.task);
  const moves = props.columns;
  const trigger = (
    <Pressable
      accessibilityRole={moves.length ? "button" : undefined}
      accessibilityLabel={gt("Issue state, {state}", { state: status.label })}
      disabled={!moves.length || props.busy}
      className="min-h-8 flex-row items-center gap-1.5 active:opacity-70"
    >
      <SymbolView name={status.icon} size={14} tintColorClassName={status.tint} />
      <Text className={`text-xs font-t3-medium ${status.text}`}>{status.label}</Text>
      {moves.length ? (
        <SymbolView name="chevron.down" size={9} tintColorClassName="accent-icon-muted" />
      ) : null}
    </Pressable>
  );
  if (!moves.length) return trigger;
  return (
    <View className="self-start">
      <Menu
        title={gt("Issue state")}
        actions={moves.map((move) => ({ id: move.id, title: move.name }))}
        onPressAction={({ nativeEvent }) => {
          if (moves.some((move) => move.id === nativeEvent.event)) props.onMove(nativeEvent.event);
        }}
      >
        {trigger}
      </Menu>
    </View>
  );
}

function IssueIdentity(props: {
  readonly task: IssueSummary;
  readonly access: IssueAccess | null;
  readonly busy: boolean;
  readonly onMove: (columnId: string) => void;
  readonly onEditLabels: () => void;
  readonly onEditAssignees: () => void;
}) {
  const gt = useGT();
  const { task, access } = props;
  const canLabel = access?.labels === true;
  const canAssign = access?.assignees === true;
  const assignees = taskAssignees(task);
  return (
    <View className="gap-3">
      <IssueStateControl
        task={task}
        columns={access?.columns ?? []}
        busy={props.busy}
        onMove={props.onMove}
      />
      <Text selectable className="text-xl font-t3-bold leading-7">
        {task.title}
      </Text>
      <View className="flex-row items-center gap-2">
        <PullRequestAvatar actor={issueActor(task.author)} size={20} />
        <Text className="min-w-0 flex-1 text-xs font-t3-medium" numberOfLines={1}>
          {task.author?.login ?? gt("Unknown author")}
        </Text>
        {task.createdAt === undefined ? null : (
          <Text className="shrink text-right text-2xs text-foreground-muted" numberOfLines={1}>
            <T>
              Opened{" "}
              <Var>
                <RelativeTime timestamp={new Date(task.createdAt).toISOString()} />
              </Var>{" "}
              ago
            </T>
          </Text>
        )}
      </View>
      {task.labels.length || canLabel ? (
        <View className="flex-row flex-wrap gap-2">
          {task.labels.map((name) => (
            <IssueLabelPill key={name} name={name} />
          ))}
          {canLabel ? (
            <Chip
              label={
                task.labels.length
                  ? gt("Edit", { $context: "verb, edits labels" })
                  : gt("Add labels")
              }
              icon="tag"
              size="small"
              accessibilityLabel={gt("Edit labels")}
              onPress={props.onEditLabels}
            />
          ) : null}
        </View>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="text-xs text-foreground-muted">
          <T>Assignees</T>
        </Text>
        {assignees.length === 0 ? (
          <Text className="text-xs text-foreground-muted">
            <T context="no assignees">none</T>
          </Text>
        ) : null}
        {assignees.map((person) => (
          <View key={assigneeKey(person)} className="flex-row items-center gap-1.5">
            <PullRequestAvatar actor={issueActor(person)} size={18} />
            <Text className="text-xs font-t3-medium">{person.login}</Text>
          </View>
        ))}
        {canAssign ? (
          <Chip
            label={
              assignees.length
                ? gt("Edit", { $context: "verb, edits assignees" })
                : gt("Assign", { $context: "verb, assigns people to an issue" })
            }
            icon="person.badge.plus"
            size="small"
            accessibilityLabel={gt("Edit assignees")}
            onPress={props.onEditAssignees}
          />
        ) : null}
      </View>
    </View>
  );
}

function LinkedPullRequests(props: { readonly links: readonly TaskProviderPullRequest[] }) {
  const gt = useGT();
  return (
    <View className="gap-2">
      <PullRequestSectionHeading>
        <T>Linked pull requests</T>
      </PullRequestSectionHeading>
      {props.links.map((link) => {
        const status =
          link.state === "unknown"
            ? { icon: "link" as const, tint: "accent-icon-muted", label: gt("Unknown status") }
            : pullRequestStatus({ state: link.state, isDraft: false });
        const repository = URL.canParse(link.url)
          ? new URL(link.url).pathname.split("/").slice(1, 3).join("/")
          : "";
        return (
          <Pressable
            key={link.url}
            accessibilityRole="button"
            accessibilityLabel={gt("{status} pull request {number}, {title}", {
              status: status.label,
              number: String(link.number),
              title: link.title,
            })}
            onPress={() => void tryOpenExternalUrl(link.url)}
            className="flex-row items-center gap-2 rounded-2xl bg-grouped-card p-3 active:opacity-70"
          >
            <SymbolView name={status.icon} size={15} tintColorClassName={status.tint} />
            <View className="min-w-0 flex-1">
              <Text className="text-sm" numberOfLines={2}>
                {link.title}
              </Text>
              <Text className="font-mono text-2xs text-foreground-muted" numberOfLines={1}>
                {repository}#{link.number}
                {link.closesIssue
                  ? ` · ${gt("closes", { $context: "the pull request closes this issue" })}`
                  : ""}
              </Text>
            </View>
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
          </Pressable>
        );
      })}
    </View>
  );
}

function LinkedSessions(props: { readonly hostId: string; readonly taskId: string }) {
  const gt = useGT();
  const openThread = useOpenThread();
  const { hostId } = props;
  const canRead = useListened(
    solus.connections.changes,
    () =>
      solus.connections.existing(hostId)?.facts.value("capabilities")?.linkedSessions === true,
  );
  const sessions = useHostQuery(
    solus.issueRecords.sessions,
    canRead ? solus.issueRecords.sessions.key(hostId, { taskId: props.taskId }) : null,
  ).data;
  if (!sessions || sessions.length === 0) return null;
  return (
    <View className="gap-2">
      <PullRequestSectionHeading>
        <T>Linked threads</T>
      </PullRequestSectionHeading>
      {sessions.map((session) => {
        const title = session.title || gt("Untitled thread");
        return (
          <Pressable
            key={session.sessionId}
            accessibilityRole="button"
            accessibilityLabel={gt("Open thread {title}", { title })}
            onPress={() => openThread({ environmentId: hostId, threadId: session.sessionId })}
            className="flex-row items-center gap-2 rounded-2xl bg-grouped-card p-3 active:opacity-70"
          >
            <SymbolView name="bubble.left" size={15} tintColorClassName="accent-icon-muted" />
            <View className="min-w-0 flex-1">
              <Text className="text-sm" numberOfLines={2}>
                {title}
              </Text>
              {session.archivedAt !== null ? (
                <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                  <T>Archived thread</T>
                </Text>
              ) : null}
            </View>
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
          </Pressable>
        );
      })}
    </View>
  );
}

const IssueCommentCard = memo(function IssueCommentCard(props: {
  readonly comment: IssueComment;
  readonly onSettle?: (commentId: string, action: "retry" | "discard") => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { comment } = props;
  const author = commentAuthor(comment);
  const isInternal = comment.audience === "internal";
  return (
    <View
      className={
        isInternal ? "gap-3 rounded-2xl bg-warning/15 p-3" : "gap-3 rounded-2xl bg-grouped-card p-3"
      }
    >
      <View accessible accessibilityRole="header" className="flex-row items-center gap-2">
        <PullRequestAvatar actor={namedActor(author)} size={22} />
        <Text className="min-w-0 flex-1 text-sm font-t3-medium" numberOfLines={1}>
          {author ?? gt("Unknown author")}
        </Text>
        {isInternal ? (
          <Text className="text-2xs font-t3-medium text-warning-foreground">
            {gt("Internal note")}
          </Text>
        ) : null}
        <Text className="text-2xs text-foreground-tertiary">
          {relativeTime(new Date(comment.createdAt).toISOString(), undefined, messages)}
        </Text>
      </View>
      <PullRequestMarkdown markdown={comment.body} />
      {comment.unsent ? (
        <View className="gap-1">
          <Text className="text-xs text-foreground-muted">
            {gt("Comment not sent.")} {comment.sendError ?? ""}
          </Text>
          {props.onSettle ? (
            <View className="flex-row gap-2">
              <Button
                label={gt("Try again")}
                size="compact"
                onPress={() => props.onSettle?.(comment.id, "retry")}
              />
              <Button
                label={gt("Discard")}
                size="compact"
                onPress={() => props.onSettle?.(comment.id, "discard")}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const IssueEventRow = memo(function IssueEventRow({
  event,
}: {
  readonly event: TaskProviderEvent;
}) {
  const gt = useGT();
  const messages = useMessages();
  const link = event.link;
  return (
    <View className="flex-row items-center gap-2 px-1">
      <PullRequestAvatar actor={namedActor(event.actor)} size={18} />
      <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
        <Text className="text-xs font-t3-medium">
          {event.actor ?? gt("Someone", { $context: "an unknown person" })}
        </Text>{" "}
        {event.text}
        {link ? (
          <Text
            accessibilityRole="link"
            className="text-xs text-foreground underline"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            {" "}
            {link.label}
          </Text>
        ) : null}
      </Text>
      <Text className="text-2xs text-foreground-tertiary">
        {relativeTime(new Date(event.at).toISOString(), undefined, messages)}
      </Text>
    </View>
  );
});

function IssueLoadingBody() {
  const gt = useGT();
  return (
    <View
      className="gap-5"
      accessibilityLabel={gt("Loading issue")}
      accessibilityState={{ busy: true }}
    >
      <View className="gap-3">
        <PullRequestSectionHeading>
          <T>Description</T>
        </PullRequestSectionHeading>
        <View className="gap-3 py-1">
          <View className="h-4 w-full rounded bg-subtle-strong" />
          <View className="h-4 w-full rounded bg-subtle-strong" />
          <View className="h-4 w-3/4 rounded bg-subtle-strong" />
        </View>
      </View>
      <View className="gap-3">
        <PullRequestSectionHeading>
          <T>Activity</T>
        </PullRequestSectionHeading>
        <View className="h-20 rounded-2xl bg-subtle-strong" />
        <View className="h-20 rounded-2xl bg-subtle-strong" />
      </View>
    </View>
  );
}

function ComposerSpacer({ height }: { readonly height: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ height: height.get() }));
  return <Animated.View style={style} />;
}

function IssueComposerDock(props: {
  readonly hostId: string;
  readonly taskId: string;
  readonly label: string;
  readonly audiences: boolean;
  readonly blocked: string | null;
  readonly posting: boolean;
  readonly contentMaxWidth: number | undefined;
  readonly insets: ReturnType<typeof deriveBottomControlInsets>;
  readonly height: SharedValue<number>;
  readonly onSubmit: (body: string, audience?: IssueCommentAudience) => Promise<boolean>;
}) {
  const bottomInset = useComposerBottomInset();
  const deviceType = useDeviceType();
  const [isFocused, setFocused] = useState(false);
  const scope = useListened(solus.account.changes, () => solus.sessionCache.scope());
  const draftKey = solus.issueCommentDrafts.key(props.hostId, props.taskId, scope);
  return (
    <KeyboardStickyView
      enabled={deviceType !== "duo-unfolded" || isFocused}
      pointerEvents="box-none"
      style={{ position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }}
      offset={{ closed: 0, opened: bottomInset }}
    >
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          bottom: props.insets.bottom,
          left: props.insets.left,
          right: props.insets.right,
        }}
      >
        <IssueCommentComposer
          key={draftKey}
          draftKey={draftKey}
          audiences={props.audiences}
          ownerKey={JSON.stringify(["issue-comment", scope, props.hostId, props.taskId])}
          isCurrent={() => solus.sessionCache.scope() === scope}
          label={props.label}
          blocked={props.blocked}
          posting={props.posting}
          bottomInset={bottomInset}
          contentMaxWidth={props.contentMaxWidth}
          onSubmit={props.onSubmit}
          onHeightChange={(height) => props.height.set(height)}
          onFocusChange={setFocused}
        />
      </View>
    </KeyboardStickyView>
  );
}

export function IssueRouteScreen({ route }: StaticScreenProps<IssueParams>) {
  return <IssueRoute key={issueParamsKey(route.params)} params={route.params} />;
}

function IssueRoute({ params }: { readonly params: IssueParams }) {
  const gt = useGT();
  const messages = useMessages();
  const { hostId, taskId, target } = issueOf(params);
  const navigation = useNavigation();
  const returnToList = useAndroidWorkspaceBack();
  const { layout } = useAdaptiveWorkspaceLayout();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const [screenMetrics, setScreenMetrics] = useState<NativeLayoutMetrics | null>(null);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const controlInsets = deriveBottomControlInsets(
    usesNativeWorkspaceColumns ? columnMetrics : screenMetrics,
  );
  const composerHeight = useSharedValue(0);
  const isConnected = useHostConnected(hostId);
  const issueKey = solus.issueRecords.issue.key(hostId, target);
  const query = useHostQuery(solus.issueRecords.issue, issueKey);
  const view = query.data;
  const [listed] = useState(() => (taskId === null ? null : solus.issues.listed(hostId, taskId)));
  const task: IssueSummary | null = view?.details.task ?? listed;
  useCopyReferenceTarget("issue", task?.url);
  const held = useIssueAccess(hostId, view);
  const access = held?.access ?? null;
  const timeline = view ? issueTimeline(view) : null;
  const isLoadingOlder = useListened(solus.issueRecords.changes, () =>
    solus.issueRecords.isLoadingOlder(issueKey),
  );
  const olderError = useListened(solus.issueRecords.changes, () =>
    solus.issueRecords.olderErrorOf(issueKey),
  );
  const repository = task ? repositoryOfIssue(task) : null;
  const folderPath = useIssueFolderPath(hostId, task);

  const [busy, setBusy] = useState<"comment" | "state" | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [isRefreshing, setRefreshing] = useState(false);
  const running = useRef(false);
  const run = async (kind: NonNullable<typeof busy>, command: () => Promise<unknown>) => {
    if (running.current) return false;
    running.current = true;
    setBusy(kind);
    setCommandError(null);
    const result = await settle(command);
    running.current = false;
    setBusy(null);
    if (!result.ok) setCommandError(issueCommandError(result.error, messages));
    return result.ok;
  };
  const settleComment = (commentId: string, action: "retry" | "discard") => {
    if (taskId === null) return;
    void run("comment", () =>
      action === "retry"
        ? solus.issueRecords.retryComment(hostId, taskId, commentId)
        : solus.issueRecords.discardComment(hostId, taskId, commentId),
    );
  };
  const submitComment = (body: string, audience?: IssueCommentAudience) =>
    access?.comment === true && taskId !== null
      ? run("comment", () => solus.issueRecords.comment(hostId, taskId, body, audience))
      : Promise.resolve(false);
  const moveTo = (columnId: string) => {
    if (taskId !== null) void run("state", () => solus.issueRecords.move(hostId, taskId, columnId));
  };
  const refresh = async () => {
    setRefreshing(true);
    await solus.issueRecords.refresh(hostId, target);
    setRefreshing(false);
  };

  const showComposer = access?.canComment === true && taskId !== null;
  const commentBlocked =
    access?.comment === true ? null : (held?.blocked ?? gt("You cannot comment here."));
  const contentMaxWidth =
    Platform.OS === "android"
      ? ANDROID_READING_MAX_WIDTH
      : layout.usesSplitView
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;
  const url = task?.url;
  const reference = task?.reference;
  const title =
    reference === undefined
      ? gt("Issue")
      : repository && reference.startsWith(`${repository.name}#`)
        ? reference.slice(repository.name.length)
        : reference;
  const scope = repository?.name ?? params.scope;
  const loadError =
    query.error && !query.isPending
      ? (errorDisplayMessage(query.error, messages) ?? gt("Couldn't load this issue"))
      : null;
  const links = view ? issuePullRequests(view) : [];
  const historyCursor = taskId === null ? null : view?.provider?.historyCursor;
  const isLoadingActivity =
    view !== null && view.provider === null && view.providerError === null && query.isPending;
  return (
    <PullRequestMarkdownRepository
      params={{
        environmentId: hostId,
        projectId: folderPath ?? "~",
        repository: scope,
        number: 0,
      }}
      changeRequest={view && url ? { provider: view.details.task.providerId, url } : null}
    >
      <View className="flex-1 bg-screen">
        <AppBar
          title={title}
          subtitle={isConnected ? scope : gt("{scope} · Offline", { scope })}
          onBack={layout.usesSplitView ? undefined : returnToList}
          menus={[
            {
              title: gt("Issue actions"),
              icon: "ellipsis",
              items: [
                ...(access?.title
                  ? [
                      {
                        id: "edit-title",
                        title: gt("Edit title"),
                        icon: "pencil",
                        onPress: () =>
                          navigation.navigate("IssueEdit", { ...params, field: "title" }),
                      },
                    ]
                  : []),
                ...(access?.body
                  ? [
                      {
                        id: "edit-description",
                        title: gt("Edit description"),
                        icon: "doc.text",
                        onPress: () =>
                          navigation.navigate("IssueEdit", { ...params, field: "body" }),
                      },
                    ]
                  : []),
                ...(url
                  ? [
                      {
                        id: "open-on-host",
                        title: gt("Open on the tracker"),
                        icon: "arrow.up.right",
                        onPress: () => void tryOpenExternalUrl(url),
                      },
                      {
                        id: "copy-link",
                        title: gt("Copy link"),
                        icon: "link",
                        onPress: () => copyTextWithHaptic(url, { target: "issue link" }),
                      },
                      {
                        id: "share",
                        title: gt("Share…"),
                        icon: "square.and.arrow.up",
                        onPress: () =>
                          void Share.share(
                            Platform.OS === "ios" ? { url } : { message: url },
                          ).catch(() => undefined),
                      },
                    ]
                  : []),
              ],
            },
          ]}
        />
        <ScreenContent>
          {!usesNativeWorkspaceColumns ? (
            <NativeLayoutObserver onChange={setScreenMetrics} />
          ) : null}
          <NativeScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void refresh()} />}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 8,
              paddingBottom: showComposer ? 16 : 24,
            }}
          >
            {!task ? (
              loadError ? (
                <EmptyState
                  title={gt("Couldn't load this issue")}
                  detail={loadError}
                  variant="plain"
                />
              ) : (
                <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
              )
            ) : (
              <View className="gap-5">
                {taskId === null ? (
                  <Text className="text-xs text-foreground-muted">{gt("Read-only issue")}</Text>
                ) : null}
                <IssueIdentity
                  task={task}
                  access={access}
                  busy={busy === "state"}
                  onMove={moveTo}
                  onEditLabels={() => navigation.navigate("IssueLabels", params)}
                  onEditAssignees={() => navigation.navigate("IssueAssignees", params)}
                />
                {commandError || (view && loadError) ? (
                  <Text selectable className="text-sm text-danger-foreground">
                    {commandError ?? loadError}
                  </Text>
                ) : null}
                {!view || !timeline ? (
                  loadError ? (
                    <EmptyState
                      title={gt("Couldn't load this issue")}
                      detail={loadError}
                      variant="plain"
                    />
                  ) : (
                    <IssueLoadingBody />
                  )
                ) : (
                  <>
                    <PullRequestDescription markdown={view.details.task.body} />
                    {links.length > 0 ? <LinkedPullRequests links={links} /> : null}
                    <LinkedSessions hostId={hostId} taskId={view.details.task.id} />
                    <View className="gap-3">
                      <PullRequestSectionHeading>
                        {timeline.commentCount > 0
                          ? gt(
                              "{count, plural, one {Activity · {count} comment} other {Activity · {count} comments}}",
                              { count: timeline.commentCount },
                            )
                          : gt("Activity")}
                      </PullRequestSectionHeading>
                      {historyCursor && taskId !== null ? (
                        <View className="items-start gap-2">
                          {olderError ? (
                            <Text className="text-sm text-danger-foreground">
                              {gt("Older activity could not be loaded.")}
                            </Text>
                          ) : null}
                          <Button
                            label={
                              isLoadingOlder
                                ? gt("Loading…")
                                : olderError
                                  ? gt("Try again")
                                  : gt("Load more activity")
                            }
                            disabled={isLoadingOlder || isLoadingActivity}
                            onPress={() => void solus.issueRecords.loadOlderActivity(hostId, taskId)}
                          />
                        </View>
                      ) : null}
                      {isLoadingActivity ? (
                        <Text className="text-sm text-foreground-muted">
                          {gt("Loading activity…")}
                        </Text>
                      ) : view.providerError ? (
                        <View className="items-start gap-2">
                          <Text className="text-sm text-danger-foreground">
                            {view.providerError}
                          </Text>
                          <Button label={gt("Try again")} onPress={() => void refresh()} />
                        </View>
                      ) : timeline.items.length === 0 ? (
                        <Text className="text-sm text-foreground-muted">
                          <T>Nothing has happened here yet.</T>
                        </Text>
                      ) : null}
                      {timeline.items.map((item) =>
                        item.kind === "comment" ? (
                          <IssueCommentCard
                            key={item.key}
                            comment={item.comment}
                            onSettle={
                              item.comment.unsent && access?.comment && busy === null
                                ? settleComment
                                : undefined
                            }
                          />
                        ) : (
                          <IssueEventRow key={item.key} event={item.event} />
                        ),
                      )}
                    </View>
                  </>
                )}
              </View>
            )}
            {showComposer ? <ComposerSpacer height={composerHeight} /> : null}
          </NativeScrollView>
          {showComposer && taskId !== null ? (
            <IssueComposerDock
              hostId={hostId}
              taskId={taskId}
              label={title}
              audiences={view?.details.commentAudiences === true}
              blocked={commentBlocked}
              posting={busy === "comment"}
              contentMaxWidth={contentMaxWidth}
              insets={controlInsets}
              height={composerHeight}
              onSubmit={submitComment}
            />
          ) : null}
        </ScreenContent>
      </View>
    </PullRequestMarkdownRepository>
  );
}
