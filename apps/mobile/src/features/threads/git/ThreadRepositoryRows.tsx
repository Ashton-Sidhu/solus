import { formatDiffCount } from "@solus-mobile/lib/source-control/diff-count";
import type { ProjectMemberFolder, SessionFolder } from "@solus/contracts/projects";
import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import type { CheckoutStatus } from "@solus-mobile/features/git/checkout-git";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { useIsFocused } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { memo, useMemo, useState } from "react";

import { ProjectFavicon } from "../../../components/ProjectFavicon";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import type { MessageResolver } from "../../../i18n/messages";
import { useCheckoutPullRequest, useCheckoutStatus } from "./CheckoutGit";
import { solus } from "../../../runtime";
import { useSessionFolders } from "../use-session-controller";
import { useProjectMemberFolders } from "./project-member-folders";
import type { GitRepositoryTarget } from "./git-repository-target";
import {
  pinnableRepositories,
  SESSION_REPOSITORY_SECTIONS_VISIBLE,
  sessionFolderMark,
  sessionFolderMarkText,
  sessionRepositorySections,
  type SessionRepositorySections,
} from "./session-repositories";

type OtherRepository = Pick<ProjectMemberFolder, "path" | "name">;

function repositoryRowDescription(
  status: CheckoutStatus | null,
  error: string | null,
  resolve: MessageResolver,
): string {
  if (status === null) return error ?? resolve(msg("Checking status"));
  if (!status.isRepo) return resolve(msg("Not a Git repository"));
  const branch = status.refName ?? resolve(msg("Detached HEAD"));
  const changedFiles = status.workingTree.files.length;
  const { insertions, deletions } = status.workingTree;
  if (changedFiles === 0) return resolve(msg("{branch} · Clean", { branch }));
  if (insertions === 0 && deletions === 0) {
    return resolve(
      msg("{branch} · {count, plural, one {{count} file} other {{count} files}}", {
        branch,
        count: changedFiles,
      }),
    );
  }
  return resolve(
    msg(
      "{branch} · {count, plural, one {{count} file} other {{count} files}} · +{insertions} −{deletions}",
      {
        branch,
        count: changedFiles,
        insertions: formatDiffCount(insertions),
        deletions: formatDiffCount(deletions),
      },
    ),
  );
}

const RepositoryRow = memo(function RepositoryRow(props: {
  readonly hostId: string;
  readonly sessionId: string;
  readonly cwd: string;
  readonly name: string;
  readonly folder: SessionFolder | null;
  readonly onOpen: (repository: GitRepositoryTarget) => void;
}) {
  const { cwd, name, folder } = props;
  const read = useCheckoutStatus(props.hostId, cwd, "summary");
  const status = read.data?.checkout ?? null;
  const { isDismissed } = useCheckoutPullRequest(props.hostId, props.sessionId, status?.pr?.url);
  const resolve = useMessages();
  const mark = folder ? sessionFolderMark(folder) : null;
  return (
    <ListRow
      leading={
        <ProjectFavicon
          environmentId={props.hostId}
          projectTitle={name}
          size={22}
          workspaceRoot={folder?.repositoryPath ?? cwd}
        />
      }
      label={name}
      description={repositoryRowDescription(
        status,
        read.error ? errorDisplayMessage(read.error, resolve) : null,
        resolve,
      )}
      detail={
        status?.isRepo && status.pr && !isDismissed
          ? `#${status.pr.number}`
          : mark
            ? sessionFolderMarkText(mark, resolve)
            : undefined
      }
      onPress={() => props.onOpen({ key: cwd, cwd, name })}
    />
  );
});

function OtherRepositoryRows(props: {
  readonly controller: ConversationController;
  readonly sections: SessionRepositorySections;
  readonly onPick: (repository: OtherRepository) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { controller } = props;
  const hostId = controller.hostId;
  const worksInTaskFolder = controller.worksInTaskFolder;
  const isFocused = useIsFocused();
  const candidates = useHostQuery(
    solus.git.worktreeCandidates,
    worksInTaskFolder && isFocused
      ? solus.git.worktreeCandidates.key(hostId, { sessionId: controller.run.sessionId })
      : null,
  );
  const members = useProjectMemberFolders(
    hostId,
    worksInTaskFolder ? null : (controller.run.projectId ?? null),
  );
  const workingDirectory = controller.run.workingDirectory;
  const repositories = useMemo(
    (): readonly OtherRepository[] | null =>
      worksInTaskFolder
        ? candidates.data
        : members.folders === null
          ? null
          : pinnableRepositories({
              members: members.folders,
              sections: props.sections,
              workingDirectory,
            }),
    [worksInTaskFolder, candidates.data, members.folders, props.sections, workingDirectory],
  );
  if (repositories === null) {
    return (
      <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
        {(worksInTaskFolder
          ? candidates.error && errorDisplayMessage(candidates.error, m)
          : members.error) ?? gt("Loading repositories…")}
      </Text>
    );
  }
  if (repositories.length === 0) {
    return (
      <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
        <T>No other repositories</T>
      </Text>
    );
  }
  return repositories.map((repository) => (
    <ListRow
      key={repository.path}
      icon="plus"
      label={repository.name}
      onPress={() => props.onPick(repository)}
    />
  ));
}

function OtherRepositoriesPicker(props: {
  readonly controller: ConversationController;
  readonly sections: SessionRepositorySections;
  readonly pinnedCount: number;
  readonly onShowAll: () => void;
}) {
  const { controller } = props;
  const gt = useGT();
  const [isOpen, setIsOpen] = useState(false);
  const [addingName, setAddingName] = useState<string | null>(null);
  const worksInTaskFolder = controller.worksInTaskFolder;
  const addWorktree = (repository: OtherRepository) => {
    if (addingName !== null) return Promise.resolve();
    setAddingName(repository.name);
    setIsOpen(false);
    return controller
      .addRepositoryWorktree(repository.path)
      .then(props.onShowAll, (error) =>
        Dialog.alert(
          gt("Could not add {name}", { name: repository.name }),
          error instanceof Error ? error.message : String(error),
        ),
      )
      .then(() => setAddingName(null));
  };
  const pin = (repository: OtherRepository) => {
    solus.repositoryPins.pin(controller.hostId, controller.run.sessionId, {
      path: repository.path,
      name: repository.name,
    });
    if (props.pinnedCount >= SESSION_REPOSITORY_SECTIONS_VISIBLE) props.onShowAll();
    setIsOpen(false);
  };
  const hint = worksInTaskFolder ? gt("Add a worktree") : gt("Show in this thread");
  return (
    <>
      <ListRow
        icon="folder.badge.plus"
        label={
          addingName === null
            ? gt("Other repositories…")
            : gt("Adding a worktree of {name}…", { name: addingName })
        }
        description={isOpen || addingName !== null ? undefined : hint}
        disabled={addingName !== null}
        onPress={() => setIsOpen((current) => !current)}
      />
      {isOpen ? (
        <OtherRepositoryRows
          controller={controller}
          sections={props.sections}
          onPick={(repository) =>
            worksInTaskFolder ? void addWorktree(repository) : pin(repository)
          }
        />
      ) : null}
    </>
  );
}

export function ThreadRepositoryRows(props: {
  readonly controller: ConversationController;
  readonly onOpen: (repository: GitRepositoryTarget) => void;
}) {
  const { controller } = props;
  const hostId = controller.hostId;
  const sessionId = controller.run.sessionId;
  const gt = useGT();
  const folders = useSessionFolders({ environmentId: hostId, threadId: sessionId });
  const pinned = useListened(solus.repositoryPins.changes, () =>
    solus.repositoryPins.pinsOf(hostId, sessionId),
  );
  const canReadFiles = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.files.read"),
  );
  const [showAll, setShowAll] = useState(false);
  const worksInTaskFolder = controller.worksInTaskFolder;
  const workingDirectory = controller.run.workingDirectory;
  const reachesMore = worksInTaskFolder || (controller.run.projectId ?? null) !== null;

  const sections = useMemo(
    () =>
      sessionRepositorySections({ folders, pinned, workingDirectory, showAll, worksInTaskFolder }),
    [folders, pinned, workingDirectory, showAll, worksInTaskFolder],
  );
  const offersPicker = reachesMore && canReadFiles && (!worksInTaskFolder || controller.mayDrive);
  if (sections.visible.length === 0 && !offersPicker) return null;
  const foldable =
    sections.hidden.length > 0 ||
    (showAll && sections.visible.length > SESSION_REPOSITORY_SECTIONS_VISIBLE);

  return (
    <ListSection title={gt("Repositories")}>
      {sections.visible.length === 0 && worksInTaskFolder ? (
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {gt("This thread has no repository worktrees yet.")}
        </Text>
      ) : null}
      {sections.visible.map((section) => (
        <RepositoryRow
          key={section.key}
          hostId={hostId}
          sessionId={sessionId}
          cwd={section.cwd}
          name={section.name}
          folder={section.folder}
          onOpen={props.onOpen}
        />
      ))}
      {foldable ? (
        <ListRow
          icon={showAll ? "chevron.up" : "chevron.down"}
          label={
            showAll ? gt("Show fewer") : gt("Show {count} more", { count: sections.hidden.length })
          }
          onPress={() => setShowAll((current) => !current)}
        />
      ) : null}
      {offersPicker ? (
        <OtherRepositoriesPicker
          controller={controller}
          sections={sections}
          pinnedCount={pinned.length}
          onShowAll={() => setShowAll(true)}
        />
      ) : null}
    </ListSection>
  );
}
