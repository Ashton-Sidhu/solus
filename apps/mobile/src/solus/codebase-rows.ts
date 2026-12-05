import type { Codebase, CodebaseMember, CodebaseRoot } from "@solus/contracts/codebases";
import type { Codebases, CodebaseHostMembers } from "@solus-mobile/features/codebases/codebases";
import type {
  ProjectTrackedFolder,
  WorkspaceFolderState,
  WorkspaceScannedFolder,
} from "@t3tools/contracts";


export type CodebaseFolderRow = ProjectTrackedFolder & {
  readonly state?: WorkspaceFolderState;
  readonly otherHost?: { readonly installationId: string; readonly label: string | null };
};

const FOLDER_NAME_MAX = 128;

function folderName(name: string, path: string): string {
  return name.slice(0, FOLDER_NAME_MAX).trim() || path;
}

function rootRow(root: CodebaseRoot, member: CodebaseMember | null): CodebaseFolderRow {
  const row = { path: root.path, name: folderName(root.name, root.path) };
  return member ? { ...row, state: member.state } : row;
}

function hostFolderRows(host: CodebaseHostMembers): CodebaseFolderRow[] {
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

export function codebaseFolderRowKey(row: CodebaseFolderRow): string {
  return `${row.otherHost?.installationId ?? ""}\n${row.path}`;
}

export function codebaseFolderRows(
  hosts: readonly CodebaseHostMembers[],
  hostId: string,
): CodebaseFolderRow[] {
  const own = hosts.find((host) => host.hostId === hostId);
  return [
    ...(own ? hostFolderRows(own) : []),
    ...hosts
      .filter((host) => host !== own)
      .flatMap((host) =>
        hostFolderRows(host).map((row) => ({
          ...row,
          otherHost: { installationId: host.installationId, label: host.label },
        })),
      ),
  ];
}

export function codebaseMembersOf(host: CodebaseHostMembers | undefined): CodebaseMember[] | null {
  if (!host || (host.state !== "ready" && !host.isStale)) return null;
  return host.roots.flatMap(({ member, found }) => [...(member ? [member] : []), ...found]);
}

export function codebaseScannedFolders(
  host: CodebaseHostMembers | undefined,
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

export interface ProjectPageCodebases {
  readonly sections: readonly { readonly codebase: Codebase; readonly hostId: string }[];
  readonly loose: readonly (ProjectCheckout & { readonly hostLabel: string })[];
  readonly readyHosts: readonly { readonly hostId: string; readonly label: string }[];
}

export function projectPageCodebases(
  codebases: Pick<Codebases, "hosts" | "codebasesOfFolder">,
  checkouts: readonly ProjectCheckout[],
): ProjectPageCodebases {
  const sections = new Map<string, { codebase: Codebase; hostId: string }>();
  const loose: (ProjectCheckout & { hostLabel: string })[] = [];
  const hosts = codebases.hosts();
  for (const checkout of checkouts) {
    const holding = codebases.codebasesOfFolder(checkout.hostId, checkout.path);
    for (const codebase of holding) {
      if (!sections.has(codebase.id)) sections.set(codebase.id, { codebase, hostId: checkout.hostId });
    }
    const host = hosts.find((entry) => entry.hostId === checkout.hostId);
    if (holding.length === 0 && host?.status === "ready") {
      loose.push({ ...checkout, hostLabel: host.label });
    }
  }
  return {
    sections: [...sections.values()].sort(
      (a, b) =>
        a.codebase.name.localeCompare(b.codebase.name) || a.codebase.id.localeCompare(b.codebase.id),
    ),
    loose,
    readyHosts: hosts
      .filter((host) => host.isReady)
      .map((host) => ({ hostId: host.hostId, label: host.label })),
  };
}
