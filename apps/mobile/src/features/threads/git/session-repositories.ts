import { hostPathKey, sameHostPath } from "@solus/contracts/host-path";
import type { ProjectMemberFolder, SessionFolder } from "@solus/contracts/projects";
import type { PinnedRepository } from "@solus-mobile/features/git/repository-pins";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../../i18n/messages";

export const SESSION_REPOSITORY_SECTIONS_VISIBLE = 4;

export interface SessionRepositorySection {
  readonly key: string;
  readonly name: string;
  readonly cwd: string;
  readonly folder: SessionFolder | null;
}

export interface SessionRepositorySections {
  readonly visible: readonly SessionRepositorySection[];
  readonly hidden: readonly SessionRepositorySection[];
}

const NO_SECTIONS: SessionRepositorySections = Object.freeze({
  visible: Object.freeze([]),
  hidden: Object.freeze([]),
});

export function sessionRepositorySections(input: {
  readonly folders: readonly SessionFolder[];
  readonly pinned: readonly PinnedRepository[];
  readonly workingDirectory: string | null;
  readonly showAll: boolean;
  readonly worksInTaskFolder: boolean;
}): SessionRepositorySections {
  const sections: SessionRepositorySection[] = [];
  const seen = new Set<string>(input.workingDirectory === null ? [] : [input.workingDirectory]);
  const add = (path: string, name: string, folder: SessionFolder | null) => {
    if (seen.has(path)) return;
    seen.add(path);
    sections.push({ key: path, name, cwd: path, folder });
  };
  for (const pin of input.worksInTaskFolder ? [] : input.pinned) add(pin.path, pin.name, null);
  for (const folder of input.folders) add(folder.path, folder.name, folder);
  if (sections.length === 0) return NO_SECTIONS;
  if (input.showAll || sections.length <= SESSION_REPOSITORY_SECTIONS_VISIBLE) {
    return { visible: sections, hidden: NO_SECTIONS.hidden };
  }
  return {
    visible: sections.slice(0, SESSION_REPOSITORY_SECTIONS_VISIBLE),
    hidden: sections.slice(SESSION_REPOSITORY_SECTIONS_VISIBLE),
  };
}

export function pinnableRepositories<Member extends Pick<ProjectMemberFolder, "path" | "name" | "state">>(input: {
  readonly members: readonly Member[];
  readonly sections: SessionRepositorySections;
  readonly workingDirectory: string | null;
}): Member[] {
  const shown = new Set(
    [...input.sections.visible, ...input.sections.hidden].map((section) =>
      hostPathKey(section.key),
    ),
  );
  return input.members.filter(
    (member) =>
      member.state === "git" &&
      (input.workingDirectory === null || !sameHostPath(member.path, input.workingDirectory)) &&
      !shown.has(hostPathKey(member.path)),
  );
}

export type SessionFolderMark = "worktree" | "attached" | "created" | "observed";

export function sessionFolderMark(folder: SessionFolder): SessionFolderMark | null {
  if (!sameHostPath(folder.path, folder.repositoryPath)) return "worktree";
  return folder.source === "codebase" ? null : folder.source;
}

export function sessionFolderMarkText(
  mark: SessionFolderMark,
  resolve: MessageResolver = m,
): string {
  switch (mark) {
    case "worktree":
      return resolve(
        msg("Worktree", {
          $context:
            "mark of a repository row: the session works in its own worktree of the repository",
        }),
      );
    case "attached":
      return resolve(
        msg("Attached", {
          $context: "mark of a repository row: a folder that was attached to the session",
        }),
      );
    case "created":
      return resolve(
        msg("Created", { $context: "mark of a repository row: a folder that the session made" }),
      );
    case "observed":
      return resolve(
        msg("Not attached", {
          $context:
            "mark of a repository row: the session changed the folder, but the agent was not given the folder",
        }),
      );
  }
}

export interface SessionFolderActions {
  readonly tracksWithGit: boolean;
  readonly attaches: boolean;
  readonly detaches: boolean;
}

export function sessionFolderActions(folder: SessionFolder): SessionFolderActions {
  return {
    tracksWithGit: folder.state === "plain",
    attaches: !folder.granted,
    detaches: folder.granted && folder.source === "attached",
  };
}
