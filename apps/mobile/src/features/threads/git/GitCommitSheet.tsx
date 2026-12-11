import { useSessionController } from "../use-session-controller";
import { useCheckoutCommit, useCheckoutGitTarget } from "./CheckoutGit";
import { solus } from "../../../runtime";
import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import type { GitActionInput } from "@solus-mobile/features/git/checkout-git";
import { useListened } from "@solus-mobile/app/app-context";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { Listeners } from "@solus-mobile/lib/listeners";
import type { ChangedFileStat } from "@solus/contracts/git-types";
import { FilePreviewLoading } from "../../files/FilePreviewFeedback";
import { EmptyState } from "../../../components/ui/EmptyState";
import { FitSheet } from "../../../components/ui/FitSheet";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { Button } from "../../../components/ui/Button";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { memo, useCallback, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { Pressable, View } from "react-native";
import { formatDiffCount } from "@solus-mobile/lib/source-control/diff-count";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { type GitRepositoryRouteParams } from "./git-repository-target";

type GitCommitSheetProps = StaticScreenProps<
  {
    readonly environmentId: string;
    readonly threadId: string;
  } & GitRepositoryRouteParams
>;

interface CommitDraft {
  readonly branch: string | null;
  readonly excluded: ReadonlySet<string>;
  readonly message: string;
}

interface CommitMessageHandle {
  readonly message: string;
}

const NO_EXCLUDED: ReadonlySet<string> = new Set();
const retainedCommitDrafts = new Map<string, CommitDraft>();
const retainedCommitDraftChanges = new Listeners();

export function GitCommitSheet(props: GitCommitSheetProps) {
  const controller = useSessionController(props.route.params);
  return controller ? (
    <Commit
      key={JSON.stringify(props.route.params)}
      controller={controller}
      params={props.route.params}
    />
  ) : (
    <EmptyState title="Session unavailable" detail="Open the session to commit changes." />
  );
}
function Commit({
  controller,
  params,
}: {
  controller: ConversationController;
  params: GitCommitSheetProps["route"]["params"];
}) {
  const m = useMessages();
  const target = useCheckoutGitTarget(controller, params);
  const { git, files } = useCheckoutCommit(controller, target);
  const selectionKey = JSON.stringify([solus.sessionCache.scope(), controller.hostId, target.cwd]);
  const error = files.error ? (errorDisplayMessage(files.error, m) ?? String(files.error)) : git.error;
  if (error)
    return (
      <EmptyState
        title="Git unavailable"
        detail={error}
        actionLabel="Retry"
        onAction={() => {
          files.refresh();
          git.refresh();
        }}
      />
    );
  if (!files.data || !git.status) return <FilePreviewLoading message="Loading changed files…" />;
  const allFiles = files.data;
  const branch = git.status.refName;
  return (
    <GitCommitForm
      key={JSON.stringify([selectionKey, branch])}
      selectionKey={selectionKey}
      allFiles={allFiles}
      branch={branch}
      busy={git.busy}
      canWriteSourceControl={git.canWrite}
      canCreateFeatureBranch={git.canWrite && controller.canChooseStart}
      isDefaultRef={git.status.isDefaultRef}
      repositoryName={target.repository?.name}
      onCommit={(input) =>
        git.perform({
          ...input,
          filePaths: input.filePaths ?? allFiles.map((file) => file.path),
          ...(branch !== null && { expectedBranch: branch }),
        })
      }
    />
  );
}

function CommitMessageField(props: {
  readonly ref: Ref<CommitMessageHandle>;
  readonly retained: CommitDraft | undefined;
  readonly branch: string | null;
}) {
  const gt = useGT();
  const { retained } = props;
  const [message, setMessage] = useState(retained?.branch === props.branch ? retained.message : "");
  const [previousRetained, setPreviousRetained] = useState(retained);
  if (previousRetained !== retained) {
    setPreviousRetained(retained);
    if (retained === undefined && previousRetained?.message === message) setMessage("");
  }
  useImperativeHandle(props.ref, () => ({ message }), [message]);
  return (
    <View className="gap-2">
      <Text className="text-sm font-t3-medium text-foreground">
        <T>Commit message</T>
      </Text>
      <TextInput
        multiline
        accessibilityLabel={gt("Commit message")}
        value={message}
        onChangeText={setMessage}
        placeholder={gt("Describe your changes…")}
        textAlignVertical="top"
        className="min-h-24 rounded-xl bg-subtle px-4 py-3 text-base"
      />
      <Text className="text-xs text-foreground-muted">
        <T>Leave empty to generate a message automatically.</T>
      </Text>
    </View>
  );
}

const CommitFileRow = memo(function CommitFileRow(props: {
  readonly file: ChangedFileStat;
  readonly included: boolean;
  readonly onToggle: (path: string) => void;
}) {
  const { file, included } = props;
  const slash = file.path.lastIndexOf("/");
  const name = file.path.slice(slash + 1);
  const directory = slash >= 0 ? file.path.slice(0, slash) : null;
  return (
    <Pressable
      className="min-h-16 flex-row items-center gap-3 border-t border-border-subtle py-3"
      accessibilityRole="checkbox"
      accessibilityLabel={file.path}
      accessibilityState={{ checked: included }}
      onPress={() => props.onToggle(file.path)}
    >
      <View
        className={cn(
          "size-5 items-center justify-center rounded-full",
          included ? "bg-primary" : "border border-input-border",
        )}
      >
        {included ? (
          <SymbolView name="checkmark" size={13} tintColorClassName="accent-primary-foreground" />
        ) : null}
      </View>
      <View className="flex-1 gap-1">
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          className="text-sm font-t3-medium text-foreground"
        >
          {name}
        </Text>
        {directory ? (
          <Text numberOfLines={1} ellipsizeMode="middle" className="text-xs text-foreground-muted">
            {directory}
          </Text>
        ) : null}
      </View>
      <View className="flex-row gap-2">
        <Text className="text-xs text-adaptive-emerald-700-300">
          +{formatDiffCount(file.additions)}
        </Text>
        <Text className="text-xs text-adaptive-rose-700-300">
          −{formatDiffCount(file.deletions)}
        </Text>
      </View>
    </Pressable>
  );
});

function GitCommitForm({
  allFiles,
  isDefaultRef,
  busy,
  canWriteSourceControl,
  canCreateFeatureBranch,
  branch,
  selectionKey,
  repositoryName,
  onCommit,
}: {
  allFiles: readonly ChangedFileStat[];
  isDefaultRef: boolean;
  busy: boolean;
  canWriteSourceControl: boolean;
  canCreateFeatureBranch: boolean;
  branch: string | null;
  selectionKey: string;
  repositoryName?: string;
  onCommit: (input: GitActionInput) => Promise<boolean>;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const retained = useListened(retainedCommitDraftChanges, () =>
    retainedCommitDrafts.get(selectionKey),
  );
  const messageField = useRef<CommitMessageHandle>(null);
  const [excludedFiles, setExcludedFiles] = useState<ReadonlySet<string>>(
    retained?.branch === branch ? retained.excluded : NO_EXCLUDED,
  );
  const [previousRetained, setPreviousRetained] = useState(retained);
  if (previousRetained !== retained) {
    setPreviousRetained(retained);
    if (retained === undefined && previousRetained?.excluded === excludedFiles) {
      setExcludedFiles(NO_EXCLUDED);
    }
  }
  const toggleFile = useCallback(
    (path: string) =>
      setExcludedFiles((current) => {
        const next = new Set(current);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      }),
    [],
  );
  const selected = useMemo(() => {
    const files = allFiles.filter((file) => !excludedFiles.has(file.path));
    return {
      files,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    };
  }, [allFiles, excludedFiles]);
  const allSelected = selected.files.length === allFiles.length;
  const noneSelected = selected.files.length === 0;

  const runCommitAction = async (onFeatureBranch: boolean) => {
    if (!canWriteSourceControl || (onFeatureBranch && !canCreateFeatureBranch)) return;
    const message = messageField.current?.message ?? "";
    const commitMessage = message.trim();
    const submitted: CommitDraft = { branch, excluded: excludedFiles, message };
    retainedCommitDrafts.set(selectionKey, submitted);
    retainedCommitDraftChanges.notify();
    navigation.goBack();
    const committed = await onCommit({
      action: "commit",
      onFeatureBranch,
      ...(commitMessage ? { commitMessage } : {}),
      ...(excludedFiles.size > 0 ? { filePaths: selected.files.map((file) => file.path) } : {}),
    });
    if (committed && retainedCommitDrafts.get(selectionKey) === submitted) {
      retainedCommitDrafts.delete(selectionKey);
      retainedCommitDraftChanges.notify();
    }
  };

  return (
    <FitSheet
      header={
        <SheetHeader
          title={gt("Commit changes")}
          subtitle={[repositoryName, branch ?? gt("(detached HEAD)")].filter(Boolean).join(" · ")}
          onCancel={() => navigation.goBack()}
          accessibilityLabel={gt("Cancel commit")}
        />
      }
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      contentContainerClassName="px-5 pt-4 gap-5"
    >
      {isDefaultRef ? (
        <Text className="text-sm text-warning-foreground">
          <T>You’re on the default branch. You can create a new branch when committing.</T>
        </Text>
      ) : null}
      <CommitMessageField ref={messageField} retained={retained} branch={branch} />
      <View>
        <View className="flex-row items-center justify-between gap-2 pb-2">
          <View className="flex-1 gap-1">
            <Text className="text-base font-t3-bold text-foreground">
              <T>Changed files</T>
            </Text>
            <Text className="text-xs text-foreground-muted">
              <T>
                <Var>{selected.files.length}</Var> of <Var>{allFiles.length}</Var> selected · +
                <Var>{formatDiffCount(selected.additions)}</Var> −
                <Var>{formatDiffCount(selected.deletions)}</Var>
              </T>
            </Text>
          </View>
          {allFiles.length > 0 ? (
            <Button
              label={
                allSelected
                  ? gt("Deselect all")
                  : gt("Select all", { $context: "selects every changed file to commit" })
              }
              tone="text"
              onPress={() =>
                setExcludedFiles(
                  allSelected
                    ? new Set([...excludedFiles, ...allFiles.map((file) => file.path)])
                    : NO_EXCLUDED,
                )
              }
            />
          ) : null}
        </View>
        {allFiles.length === 0 ? (
          <Text className="py-4 text-sm text-foreground-muted">
            <T>No changed files to commit.</T>
          </Text>
        ) : (
          allFiles.map((file) => (
            <CommitFileRow
              key={file.path}
              file={file}
              included={!excludedFiles.has(file.path)}
              onToggle={toggleFile}
            />
          ))
        )}
      </View>
      <View className="gap-2">
        <Button
          label={gt("Commit changes")}
          icon="checkmark"
          tone="primary"
          fullWidth
          disabled={!canWriteSourceControl || noneSelected || busy}
          onPress={() => void runCommitAction(false)}
        />
        <Button
          label={gt("Commit on a new branch")}
          icon="arrow.branch"
          tone="text"
          fullWidth
          disabled={!canWriteSourceControl || !canCreateFeatureBranch || noneSelected || busy}
          onPress={() => void runCommitAction(true)}
        />
      </View>
    </FitSheet>
  );
}
