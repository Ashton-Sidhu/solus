import type { Integration, IntegrationPlaceKeys } from "@solus/contracts/integration-types";
import { describe, expect, it } from "vite-plus/test";
import {
  mcpProjectMenuState,
  mcpProjectMenuStatus,
  mcpServerRowDetail,
  mcpThreadPlace,
  type McpPlaceServers,
} from "./mcp-project-menu";

const server = (id: string, name: string, fields: Partial<Integration> = {}): Integration => ({
  id,
  organizationId: "local",
  ownerKey: "person",
  kind: "mcp",
  slug: id,
  name,
  url: `https://${id}.example.com/mcp`,
  auth: { kind: "none" },
  disabledTools: [],
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  ...fields,
});

/** The host's keys of the project /work/solus. */
const solusProject: IntegrationPlaceKeys = { kind: "project", path: "/work/solus", name: "solus", projectKey: "key-solus" };
/** The host's keys of the codebase "shop", with the members solus and site. */
const shopCodebase: IntegrationPlaceKeys = {
  kind: "codebase",
  codebaseId: "shop",
  name: "shop",
  members: [
    { path: "/work/solus", name: "solus", projectKey: "key-solus" },
    { path: "/work/site", name: "site", projectKey: "key-site" },
  ],
};

function state(
  integrations: readonly Integration[] | undefined,
  overrides: Partial<Parameters<typeof mcpProjectMenuState>[0]> = {},
  keys: IntegrationPlaceKeys = solusProject,
) {
  const data: McpPlaceServers | undefined = integrations ? { integrations, keys } : undefined;
  return mcpProjectMenuState({
    place: keys.kind === "project" ? { projectPath: keys.path } : { codebaseId: keys.codebaseId },
    connected: true,
    mayUse: true,
    read: { data },
    saving: new Map(),
    ...overrides,
  });
}

describe("mcpProjectMenuState", () => {
  it("lists the all-projects servers and this project's own, and counts the ones on here", () => {
    const menu = state([
      server("linear", "Linear", { offInProjects: ["key-solus"] }),
      server("docs", "Docs", { projectKey: "key-solus", projectName: "solus" }),
      server("site-db", "Site DB", { projectKey: "key-site", projectName: "site" }),
      server("github", "GitHub", { offInProjects: ["key-site"] }),
      server("shop-db", "Shop DB", { codebaseId: "shop", codebaseName: "shop" }),
    ]);
    expect(menu.kind).toBe("ready");
    if (menu.kind !== "ready") return;
    // Another project's server and a codebase's server cannot join this project's runs, so they do not show.
    expect(menu.servers.map((row) => [row.integration.name, row.availableIn, row.isOn])).toEqual([
      ["Docs", "This project", true],
      ["GitHub", "All projects", true],
      ["Linear", "All projects", false],
    ]);
    expect(menu.onCount).toBe(2);
    expect(mcpProjectMenuStatus(menu)).toBe("2 on in solus");
  });

  it("says that a project server replaces the all-projects server of the same name, and keeps it switchable", () => {
    const menu = state([
      server("linear", "Linear", { offInProjects: ["key-solus"] }),
      server("linear-solus", "linear", { projectKey: "key-solus", projectName: "solus" }),
    ]);
    if (menu.kind !== "ready") throw new Error(menu.kind);
    const replaced = menu.servers.find((row) => row.integration.id === "linear")!;
    expect(replaced.isReplaced).toBe(true);
    expect(mcpServerRowDetail(replaced)).toBe("Replaced here");
  });

  it("shows the state the person chose while the switch is on its way", () => {
    const menu = state([server("linear", "Linear")], { saving: new Map([["linear", false]]) });
    if (menu.kind !== "ready") throw new Error(menu.kind);
    expect(menu.servers[0]).toMatchObject({ isOn: false, isSaving: true });
    expect(menu.onCount).toBe(0);
    expect(mcpServerRowDetail(menu.servers[0]!)).toBe("Turning off…");
  });

  it("hides when no server can join this project", () => {
    // An empty menu would be a control with nothing to do.
    expect(state([server("site-db", "Site DB", { projectKey: "key-site" })]).kind).toBe("hidden");
    expect(state([]).kind).toBe("hidden");
  });

  it("hides for a chat, an older host, and no access", () => {
    const integrations = [server("linear", "Linear")];
    expect(state(integrations, { place: null }).kind).toBe("hidden");
    expect(state(integrations, { mayUse: false }).kind).toBe("hidden");
    // A host from before codebases has no `integrationPlace`.
    expect(state(undefined, { read: { error: "Unknown method: integrationPlace" } }).kind).toBe("hidden");
  });

  it("hides until a read says that the project has a server, and goes offline after", () => {
    // Before the first answer nothing is known, so the menu does not show and then go away.
    expect(state(undefined).kind).toBe("hidden");
    expect(state(undefined, { read: { error: "The host did not answer." } }).kind).toBe("hidden");
    expect(state(undefined, { connected: false }).kind).toBe("hidden");
    // A last answer does not make a switch usable while the host is away.
    expect(state([server("linear", "Linear")], { connected: false }).kind).toBe("offline");
  });

  it("lists the servers of a codebase: for all projects, its own, and the project servers of its members", () => {
    const menu = state(
      [
        server("github", "GitHub"),
        server("shop-db", "Shop DB", { codebaseId: "shop", codebaseName: "shop" }),
        server("docs", "Docs", { projectKey: "key-solus", projectName: "solus" }),
        server("site-db", "Site DB", { projectKey: "key-site", projectName: "site" }),
        server("other-db", "Other DB", { codebaseId: "other", codebaseName: "other" }),
        server("blog-db", "Blog DB", { projectKey: "key-blog", projectName: "blog" }),
      ],
      {},
      shopCodebase,
    );
    if (menu.kind !== "ready") throw new Error(menu.kind);
    // Another codebase's server and a server of a project outside the codebase do not join its runs.
    expect(menu.servers.map((row) => [row.integration.name, mcpServerRowDetail(row), row.isOn])).toEqual([
      ["Docs", "solus", true],
      ["GitHub", "All projects", true],
      ["Shop DB", "This codebase", true],
      ["Site DB", "site", true],
    ]);
    expect(mcpProjectMenuStatus(menu)).toBe("4 on in shop");
  });

  it("follows the codebase switch only: a member's project switch does not apply in a codebase session", () => {
    const integrations = [
      // Off in the member project solus, but on in the codebase.
      server("github", "GitHub", { offInProjects: ["key-solus"] }),
      server("docs", "Docs", { projectKey: "key-solus", projectName: "solus", offInProjects: ["key-solus"] }),
      server("linear", "Linear", { offInCodebases: ["shop"] }),
    ];
    const menu = state(integrations, {}, shopCodebase);
    if (menu.kind !== "ready") throw new Error(menu.kind);
    expect(menu.servers.map((row) => [row.integration.name, row.isOn])).toEqual([
      ["Docs", true],
      ["GitHub", true],
      ["Linear", false],
    ]);
    expect(menu.onCount).toBe(2);
  });

  it("does not count an all-projects server that a codebase or member server of its name replaces, and keeps it switchable", () => {
    const menu = state(
      [
        server("linear", "Linear"),
        server("linear-shop", "linear", { codebaseId: "shop", codebaseName: "shop" }),
        server("sentry", "Sentry"),
        server("sentry-site", "Sentry", { projectKey: "key-site", projectName: "site" }),
      ],
      {},
      shopCodebase,
    );
    if (menu.kind !== "ready") throw new Error(menu.kind);
    const linear = menu.servers.find((row) => row.integration.id === "linear")!;
    expect(linear).toMatchObject({ isOn: true, isReplaced: true, isSaving: false });
    expect(mcpServerRowDetail(linear)).toBe("Replaced here");
    expect(mcpServerRowDetail(menu.servers.find((row) => row.integration.id === "sentry")!)).toBe("Replaced here");
    // Only the two more specific servers join the codebase's runs.
    expect(menu.onCount).toBe(2);
  });

  it("brings a replaced server back in the count while the replacing server is being turned off", () => {
    const menu = state(
      [server("linear", "Linear"), server("linear-shop", "Linear", { codebaseId: "shop" })],
      { saving: new Map([["linear-shop", false]]) },
      shopCodebase,
    );
    if (menu.kind !== "ready") throw new Error(menu.kind);
    expect(menu.servers.find((row) => row.integration.id === "linear")!.isReplaced).toBe(false);
    expect(menu.onCount).toBe(1);
  });
});

describe("mcpThreadPlace", () => {
  it("is the session's codebase when it has one, else its project folder, and nothing for a chat", () => {
    expect(mcpThreadPlace("shop", "/work/solus")).toEqual({ codebaseId: "shop" });
    expect(mcpThreadPlace(null, "/work/solus")).toEqual({ projectPath: "/work/solus" });
    expect(mcpThreadPlace(null, null)).toBeNull();
    expect(mcpThreadPlace(null, "/Users/person/.solus/solus-chats/abc")).toBeNull();
  });
});
