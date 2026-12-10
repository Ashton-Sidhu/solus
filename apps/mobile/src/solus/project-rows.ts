import type { Project, ProjectMemberFolder, ProjectRoot } from "@solus/contracts/projects";
import type { Projects, ProjectHostFolders } from "@solus-mobile/features/projects/projects";
import type {
  ProjectTrackedFolder,
  WorkspaceFolderState,
  WorkspaceScannedFolder,
} from "@t3tools/contracts";


export type ProjectFolderRow = ProjectTrackedFolder & {
  readonly state?: WorkspaceFolderState;
  readonly otherHost?: { readonly hostId: string; readonly label: string | null };
};

const FOLDER_NAME_MAX = 128;

function folderName(name: string, path: string): string {
  return name.slice(0, FOLDER_NAME_MAX).trim() || path;
}

function rootRow(root: ProjectRoot, member: ProjectMemberFolder | null): ProjectFolderRow {
  const row = { path: root.path, name: folderName(root.name, root.path) };
  return member ? { ...row, state: member.state } : row;
}

function hostFolderRows(host: ProjectHostFolders): ProjectFolderRow[] {
  return host.roots.flatMap(({ root, member, found }) => [
    rootRow(root, member),
    ...found.map((repository) => ({
      path: repository.path,
      name: folderName(repository.name, repository.path),
      state: repository.state,
      discovered: true,
    })),
  ]);
}

export function projectFolderRowKey(row: ProjectFolderRow): string {
  return `${row.otherHost?.hostId ?? ""}\n${row.path}`;
}

export function projectFolderRows(
  hosts: readonly ProjectHostFolders[],
  hostId: string,
): ProjectFolderRow[] {
  const own = hosts.find((host) => host.hostId === hostId);
  return [
    ...(own ? hostFolderRows(own) : []),
    ...hosts
      .filter((host) => host !== own)
      .flatMap((host) =>
        hostFolderRows(host).map((row) => ({
          ...row,
          otherHost: { hostId: host.hostId, label: host.label },
        })),
      ),
  ];
}

export function memberFoldersOf(host: ProjectHostFolders | undefined): ProjectMemberFolder[] | null {
  if (!host || (host.state !== "ready" && !host.isStale)) return null;
  return host.roots.flatMap(({ member, found }) => [...(member ? [member] : []), ...found]);
}

export function projectScannedFolders(
  host: ProjectHostFolders | undefined,
): WorkspaceScannedFolder[] {
  if (!host) return [];
  const seen = new Set<string>();
  return host.roots.flatMap(({ suggestions }) =>
    suggestions.flatMap((suggestion) => {
      if (seen.has(suggestion.path)) return [];
      seen.add(suggestion.path);
      return [
        {
          path: suggestion.path,
          name: folderName(suggestion.name, suggestion.path),
          isGitRepository: false,
          source: "code-workspace" as const,
        },
      ];
    }),
  );
}

export interface ProjectCheckout {
  readonly hostId: string;
  readonly path: string;
}

export interface FolderPageProjects {
  readonly sections: readonly { readonly project: Project; readonly hostId: string }[];
  readonly loose: readonly (ProjectCheckout & { readonly hostLabel: string })[];
}

export function folderPageProjects(
  projects: Pick<Projects, "hosts" | "projectsOfFolder">,
  checkouts: readonly ProjectCheckout[],
): FolderPageProjects {
  const sections = new Map<string, { project: Project; hostId: string }>();
  const loose: (ProjectCheckout & { hostLabel: string })[] = [];
  const hosts = projects.hosts();
  for (const checkout of checkouts) {
    const holding = projects.projectsOfFolder(checkout.hostId, checkout.path);
    for (const project of holding) {
      if (!sections.has(project.id)) sections.set(project.id, { project, hostId: checkout.hostId });
    }
    const host = hosts.find((entry) => entry.hostId === checkout.hostId);
    if (holding.length === 0 && host?.status === "ready") {
      loose.push({ ...checkout, hostLabel: host.label });
    }
  }
  return {
    sections: [...sections.values()].sort(
      (a, b) =>
        a.project.name.localeCompare(b.project.name) || a.project.id.localeCompare(b.project.id),
    ),
    loose,
  };
}
