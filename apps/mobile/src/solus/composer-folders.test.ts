import type { SessionFolder } from "@solus/contracts/codebases";
import type { CodebaseHostMembers } from "@solus-mobile/features/codebases/codebases";
import { expect, it } from "vite-plus/test";
import { composerOtherFolders } from "./composer-folders";

function folder(path: string, granted: boolean): SessionFolder {
  return { path, name: path.split("/").pop()!, state: "git", repositoryPath: path, source: granted ? "codebase" : "observed", granted };
}

function host(hostId: string, roots: string[]): CodebaseHostMembers {
  return {
    installationId: `install-${hostId}`,
    hostId,
    label: hostId,
    presence: "ready",
    state: "idle",
    isStale: false,
    error: null,
    roots: roots.map((path) => ({
      root: { installationId: `install-${hostId}`, path, name: path.split("/").pop()! },
      member: null,
      found: [],
      suggestions: [],
    })),
  };
}

const codebase = [host("phone-host", ["/code/web", "/code/libs"]), host("other-host", ["/srv/api"])];

it("a started session searches the folders its host granted, never one Solus only observed", () => {
  // WHY: the host resolves the session's folders, worktrees included. An observed folder was not granted to the agent.
  expect(
    composerOtherFolders({
      isDraft: false,
      sessionFolders: [folder("/work/api", true), folder("/tmp/scratch", false)],
      draftCodebase: codebase,
      hostId: "phone-host",
    }),
  ).toEqual(["/work/api"]);
});

it("a draft searches the roots of its codebase on its own host only", () => {
  // WHY: a draft has no session folders yet, and desktop and web search its codebase. Each host indexes only its own disk.
  expect(
    composerOtherFolders({ isDraft: true, sessionFolders: [], draftCodebase: codebase, hostId: "phone-host" }),
  ).toEqual(["/code/web", "/code/libs"]);
  expect(
    composerOtherFolders({ isDraft: true, sessionFolders: [], draftCodebase: codebase, hostId: "other-host" }),
  ).toEqual(["/srv/api"]);
  expect(composerOtherFolders({ isDraft: true, sessionFolders: [], draftCodebase: [], hostId: "phone-host" })).toEqual([]);
});
