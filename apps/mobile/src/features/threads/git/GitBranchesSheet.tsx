import type { BranchRef } from "@solus/contracts/git-types";
import { sanitizeFeatureBranchName } from "@solus-mobile/features/git/lib/branch-names";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { memo, useCallback, useState } from "react";

import { SheetHeader } from "../../../components/ui/SheetHeader";
import { FitSheet } from "../../../components/ui/FitSheet";
import { FormField, FormSection } from "../../../components/ui/FormSection";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListSection } from "../../../components/ui/ListSection";
import { SheetActionButton } from "./gitSheetComponents";

const BranchRow = memo(function BranchRow(props: {
  readonly branch: BranchRef;
  readonly isInThisCheckout: boolean;
  readonly separated: boolean;
  readonly disabled: boolean;
  readonly onPick: (branch: BranchRef) => void;
}) {
  const gt = useGT();
  const { branch } = props;
  return (
    <ListChoiceRow
      label={branch.name}
      description={
        branch.worktreePath
          ? props.isInThisCheckout
            ? gt("Checked out in this thread")
            : gt("Checked out in another worktree")
          : branch.isDefault
            ? gt("Default branch")
            : gt("Local branch")
      }
      selected={branch.current}
      separated={props.separated}
      disabled={props.disabled}
      onPress={() => props.onPick(branch)}
    />
  );
});

function NewBranchSection(props: {
  readonly disabled: boolean;
  readonly create: (name: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const [name, setName] = useState("");
  return (
    <FormSection title={gt("New branch")}>
      <FormField
        value={name}
        onChangeText={setName}
        placeholder="feature/mobile-polish"
        accessibilityLabel={gt("New branch name")}
      />
      <SheetActionButton
        icon="plus"
        label={gt("Create & checkout")}
        tone="primary"
        disabled={props.disabled || name.trim().length === 0}
        onPress={() => {
          void props.create(sanitizeFeatureBranchName(name.trim())).then((created) => {
            if (!created || !navigation.isFocused()) return;
            setName("");
            navigation.goBack();
          });
        }}
      />
    </FormSection>
  );
}

export function GitBranchesForm({
  currentWorktreePath,
  branches,
  busy,
  canChangeBranch,
  checkout,
  create,
  loadMore,
  isLoadingMore,
}: {
  currentWorktreePath: string;
  branches: readonly BranchRef[] | null;
  busy: boolean;
  canChangeBranch: boolean;
  checkout: (branch: BranchRef) => Promise<boolean>;
  create: (name: string) => Promise<boolean>;
  loadMore: (() => void) | undefined;
  isLoadingMore: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const pick = useCallback(
    (branch: BranchRef) => {
      void checkout(branch).then((switched) => {
        if (switched && navigation.isFocused()) navigation.goBack();
      });
    },
    [checkout, navigation],
  );

  return (
    <FitSheet
      header={
        <SheetHeader title={gt("Branches & worktrees")} onClose={() => navigation.goBack()} />
      }
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <NewBranchSection disabled={!canChangeBranch || busy} create={create} />
      <ListSection
        title={gt("Existing branches")}
        footer={
          branches === null
            ? gt("Loading branches...")
            : branches.length === 0
              ? gt("No local branches found.")
              : undefined
        }
      >
        {branches?.map((branch, index) => {
          const isInThisCheckout = branch.worktreePath === currentWorktreePath;
          return (
            <BranchRow
              key={branch.name}
              branch={branch}
              isInThisCheckout={isInThisCheckout}
              separated={index > 0}
              disabled={!canChangeBranch || busy || (!!branch.worktreePath && !isInThisCheckout)}
              onPick={pick}
            />
          );
        })}
      </ListSection>
      {loadMore && (
        <SheetActionButton
          icon="arrow.down.circle"
          label={gt("Load more")}
          disabled={isLoadingMore}
          onPress={loadMore}
        />
      )}
    </FitSheet>
  );
}
