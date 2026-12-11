import type { Project } from "@solus/contracts/projects";
import type { Projects } from "@solus-mobile/features/projects/projects";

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
