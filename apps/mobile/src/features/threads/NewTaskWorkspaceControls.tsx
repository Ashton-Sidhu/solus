import type { WorktreeRepositorySelection } from "@t3tools/client-runtime/state/thread-repositories";
import { T, useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

function NewTaskWorkspaceIcon(props: {
  readonly workspaceMode: "local" | "worktree";
  readonly worktreePath: string | null;
  readonly size: number;
}) {
  if (props.workspaceMode === "local" && props.worktreePath === null) {
    return (
      <SymbolView
        name="folder"
        size={props.size}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    );
  }

  const boxSize = (14 * props.size) / 16;
  return (
    <View
      className="size-4"
      style={Platform.OS === "android" ? { width: boxSize, height: boxSize } : undefined}
    >
      <SymbolView
        name="folder"
        size={props.size}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <View
        className="absolute -right-1 -bottom-1"
        style={
          Platform.OS === "android" ? { right: -boxSize / 4, bottom: -boxSize / 4 } : undefined
        }
      >
        <SymbolView
          name="arrow.triangle.branch"
          size={Math.round((9 * props.size) / 16)}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
    </View>
  );
}

export function NewTaskWorkspaceControls(props: {
  readonly workspaceMode: "local" | "worktree";
  readonly worktreePath: string | null;
  readonly workspaceLabel: string;
  readonly canToggleWorkspace: boolean;
  readonly disabled: boolean;
  readonly isGitRepo: boolean;
  readonly branchLabel: string | undefined;
  readonly repositorySelection: WorktreeRepositorySelection | undefined;
  readonly onToggleWorkspace: () => void;
  readonly onChooseRepositories: () => void;
  readonly onChooseBranch: () => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const startsNewWorktree = props.workspaceMode === "worktree";
  const repositories = props.repositorySelection;
  return (
    <View className="flex-row flex-wrap items-center gap-x-1 px-2">
      {props.children}
      <ComposerInlineControl
        accessibilityHint={
          startsNewWorktree
            ? gt("Switches to the current checkout")
            : gt("Switches to a new worktree")
        }
        accessibilityLabel={props.workspaceLabel}
        disabled={props.disabled || (!startsNewWorktree && !props.canToggleWorkspace)}
        renderIcon={(size) => (
          <NewTaskWorkspaceIcon
            workspaceMode={props.workspaceMode}
            worktreePath={props.worktreePath}
            size={size}
          />
        )}
        label={props.workspaceLabel}
        maxWidth="100%"
        onPress={props.onToggleWorkspace}
        showChevron={false}
      />
      {startsNewWorktree && repositories ? (
        <View className="min-w-0 shrink">
          <ComposerInlineControl
            accessibilityHint={gt("Chooses the repositories the new worktree holds")}
            accessibilityLabel={gt("Repositories in the new worktree: {selection}", {
              selection: repositories.label,
            })}
            chevronDirection="right"
            disabled={props.disabled}
            icon="folder.badge.plus"
            label={repositories.label}
            maxWidth="100%"
            onPress={props.onChooseRepositories}
            {...(repositories.needsChoice ? { tone: "warning" as const } : {})}
          />
        </View>
      ) : null}
      {startsNewWorktree && !props.isGitRepo ? (
        <View className="min-h-8 min-w-0 shrink justify-center px-2">
          <Text className="text-sm text-foreground-muted" numberOfLines={1}>
            <T>Default branches</T>
          </Text>
        </View>
      ) : props.branchLabel !== undefined ? (
        <View className="min-w-0 shrink">
          <ComposerInlineControl
            accessibilityLabel={
              startsNewWorktree
                ? gt("Base branch: {branch}", { branch: props.branchLabel })
                : gt("Branch: {branch}", { branch: props.branchLabel })
            }
            chevronDirection="right"
            disabled={props.disabled || !props.isGitRepo}
            icon="arrow.triangle.branch"
            label={props.branchLabel}
            maxWidth="100%"
            onPress={props.onChooseBranch}
          />
        </View>
      ) : null}
    </View>
  );
}
