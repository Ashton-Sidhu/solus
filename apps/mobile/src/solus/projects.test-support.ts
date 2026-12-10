import type {
  Project,
  ProjectFolderScan,
  ProjectFolderSuggestion,
  ProjectMemberFolder,
  MemberFolderState,
} from "@solus/contracts/projects";
import {
  Projects,
  type ProjectHostConnection,
  type ProjectMachine,
} from "@solus-mobile/features/projects/projects";

interface DiskFolder {
  readonly state: MemberFolderState;
  readonly found?: readonly string[];
  readonly suggestions?: readonly ProjectFolderSuggestion[];
}

const baseName = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path;

function member(path: string, rootPath: string, state: MemberFolderState): ProjectMemberFolder {
  return {
    path,
    name: baseName(path),
    state,
    repositoryKey: null,
    rootPath,
    discovered: path !== rootPath,
    hasCommit: state === "git",
    submodule: false,
  };
}

export class FakeHost {
  readonly copies = new Map<string, Project>();
  readonly saves: Project[] = [];
  readonly disk = new Map<string, DiskFolder>();
  readonly resolved = new Map<string, string>();
  listReads = 0;
  memberReads = 0;
  saveError: string | null = null;
  isReady = true;
  generation = 1;
  private readonly changedListeners = new Set<() => void>();

  readonly connection: ProjectHostConnection = {
    api: {
      projectList: async () => {
        this.listReads += 1;
        return [...this.copies.values()];
      },
      projectSave: async (copy) => {
        if (this.saveError) throw new Error(this.saveError);
        this.saves.push(copy);
        const kept = this.copies.get(copy.id);
        if (!kept || copy.updatedAt > kept.updatedAt) this.copies.set(copy.id, copy);
        return this.copies.get(copy.id)!;
      },
      projectMemberFolders: async (solusProjectId) => {
        this.memberReads += 1;
        const project = this.copies.get(solusProjectId);
        if (!project) throw new Error("This host has no copy of the project.");
        const roots = project.roots.filter((root) => root.hostId === this.hostId);
        return {
          members: roots.flatMap((root) => {
            const folder = this.disk.get(root.path);
            return [
              member(root.path, root.path, folder?.state ?? "missing"),
              ...(root.container ? (folder?.found ?? []) : []).map((path) =>
                member(path, root.path, "git"),
              ),
            ];
          }),
          suggestions: roots.flatMap((root) =>
            (this.disk.get(root.path)?.suggestions ?? []).map((suggestion) => ({
              ...suggestion,
              rootPath: root.path,
            })),
          ),
        };
      },
      projectScanFolder: async (path) => this.scan(path),
    },
    events: {
      subscribe: (type, listener) => {
        if (type !== "projects.changed") return () => {};
        const changed = () => (listener as () => void)();
        this.changedListeners.add(changed);
        return () => {
          this.changedListeners.delete(changed);
        };
      },
    },
  };

  constructor(
    readonly hostId: string,
  ) {}

  announceChange(): void {
    for (const listener of this.changedListeners) listener();
  }

  machine(): ProjectMachine {
    return {
      hostId: this.hostId,
      label: `Host ${this.hostId}`,
      connection: this.isReady ? this.connection : null,
      generation: this.generation,
    };
  }

  private scan(asked: string): ProjectFolderScan {
    const path = this.resolved.get(asked) ?? asked;
    const folder = this.disk.get(path);
    return {
      path,
      state: folder?.state ?? "missing",
      members: (folder?.found ?? []).map((found) => member(found, path, "git")),
      suggestions: [...(folder?.suggestions ?? [])],
    };
  }
}

export class FakePhone {
  scope = "account organization";
  now = 1_000;
  hosts: FakeHost[];
  private readonly listeners = new Set<() => void>();
  private ids = 0;
  readonly projects: Projects;

  constructor(...hosts: FakeHost[]) {
    this.hosts = hosts;
    this.projects = new Projects({
      scope: () => this.scope,
      machines: () => this.hosts.map((host) => host.machine()),
      onChange: (listener) => {
        this.listeners.add(listener);
        return () => {
          this.listeners.delete(listener);
        };
      },
      uuid: () => `project-${++this.ids}`,
      now: () => this.now,
    });
  }

  async changed(): Promise<void> {
    for (const listener of this.listeners) listener();
    await settle();
  }
}

export async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

export const ELSEWHERE: Project["roots"][number] = {
  hostId: "host-elsewhere",
  path: "/srv/elsewhere",
  name: "elsewhere",
};

const TWO_ROOTS: Project["roots"] = [
  { hostId: "host-elsewhere", path: "/srv/one", name: "one" },
  { hostId: "host-elsewhere", path: "/srv/two", name: "two" },
];

export function project(
  id: string,
  updatedAt: number,
  roots: Project["roots"] = TWO_ROOTS,
  deletedAt: number | null = null,
): Project {
  return { id, name: id, roots, updatedAt, deletedAt };
}
