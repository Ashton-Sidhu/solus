import type { AtlassianCliSetup, AtlassianCliSite } from "@solus/contracts/atlassian-cli";
import type { CatalogEntry } from "@solus/contracts/integration-types";
import { describe, expect, it } from "vite-plus/test";
import {
  apiTokenValues,
  atlassianRowDetail,
  currentStepKey,
  downloadProgress,
  isAtlassianCliServer,
  isSignInPage,
  newestSetup,
  rovoServerOf,
  secondsLeft,
  setupStepRows,
  startsSignIn,
  timeLeftText,
} from "./atlassian-cli-setup";

const ACME: AtlassianCliSite = { name: "Acme", url: "https://acme.atlassian.net", cloudId: "cloud-acme" };
const SUPPORT: AtlassianCliSite = {
  name: "Acme Support",
  url: "https://acme-support.atlassian.net",
  cloudId: "cloud-support",
};

function setup(change: Partial<AtlassianCliSetup> = {}): AtlassianCliSetup {
  return {
    install: { state: "waiting" },
    signIn: { state: "waiting" },
    site: { state: "waiting" },
    rovoCommands: false,
    revision: 1,
    ...change,
  };
}

const installed = { state: "done", version: "1.4.8" } as const;
const signedIn = { state: "done", method: "oauth", account: "ada@acme.com" } as const;

describe("the copy of the setup that a client keeps", () => {
  it("keeps the copy with the highest revision, so a late answer does not replace a newer event", () => {
    const older = setup({ revision: 4 });
    const newer = setup({ revision: 7, install: installed });
    expect(newestSetup(newer, older)).toBe(newer);
    expect(newestSetup(older, newer)).toBe(newer);
  });

  it("takes the later copy of one revision, and the only copy that there is", () => {
    const first = setup({ revision: 3 });
    const second = setup({ revision: 3, rovoCommands: true });
    expect(newestSetup(first, second)).toBe(second);
    expect(newestSetup(null, first)).toBe(first);
    expect(newestSetup(first, null)).toBe(first);
  });
});

describe("the step list", () => {
  it("starts at the install, with the other steps as next", () => {
    const rows = setupStepRows(setup({ install: { state: "downloading", receivedBytes: 1, totalBytes: 2 } }));
    expect(rows.map((row) => [row.key, row.state])).toEqual([
      ["install", "current"],
      ["signIn", "next"],
      ["site", "next"],
    ]);
    expect(rows[1]?.title).toBe("Sign in");
    expect(rows[2]?.detail).toBe("Only when your account has more than one.");
  });

  it("folds each done step to one line with its fact", () => {
    const rows = setupStepRows(
      setup({ install: installed, signIn: signedIn, site: { state: "choosing", sites: [ACME, SUPPORT] } }),
    );
    expect(rows[0]).toEqual({ key: "install", state: "done", title: "CLI 1.4.8 installed", detail: null });
    expect(rows[1]).toEqual({
      key: "signIn",
      state: "done",
      title: "Connected as ada@acme.com",
      detail: "Signed in with OAuth",
    });
    expect(rows[2]).toMatchObject({ key: "site", state: "current", title: "Choose site" });
  });

  it("shows the chosen site by its host name", () => {
    const rows = setupStepRows(setup({ install: installed, signIn: signedIn, site: { state: "done", site: ACME, sites: [ACME] } }));
    expect(rows[2]).toEqual({ key: "site", state: "done", title: "acme.atlassian.net", detail: "Acme" });
  });

  it("marks a step that stopped with a message as failed", () => {
    const failedInstall = setup({ install: { state: "failed", reason: "checksum", message: "No match." } });
    expect(setupStepRows(failedInstall)[0]?.state).toBe("failed");
    const expired = setup({
      install: installed,
      signIn: { state: "failed", reason: "expired", message: "The code expired." },
    });
    expect(setupStepRows(expired)[1]?.state).toBe("failed");
  });

  it("does not show a sign-in that the person cancelled as a failure", () => {
    const cancelled = setup({
      install: installed,
      signIn: { state: "failed", reason: "cancelled", message: "Cancelled." },
    });
    expect(setupStepRows(cancelled)[1]?.state).toBe("current");
  });

  it("returns to the install when the binary is absent from a host that has the sign-in", () => {
    const withoutBinary = setup({ signIn: signedIn, site: { state: "done", site: ACME, sites: [ACME] } });
    expect(currentStepKey(withoutBinary)).toBe("install");
  });

  it("has no current step when the setup is complete", () => {
    const complete = setup({ install: installed, signIn: signedIn, site: { state: "done", site: ACME, sites: [ACME] } });
    expect(currentStepKey(complete)).toBeNull();
    expect(setupStepRows(complete).every((row) => row.state === "done")).toBe(true);
  });
});

describe("the line of the server row", () => {
  it("names the two connection methods before a server exists", () => {
    expect(atlassianRowDetail(false, null)).toBe("Rovo MCP server or Atlassian CLI");
  });

  it("names the account only when the setup is complete", () => {
    const complete = setup({ install: installed, signIn: signedIn, site: { state: "done", site: ACME, sites: [ACME] } });
    expect(atlassianRowDetail(true, complete)).toBe("Atlassian CLI. Connected as ada@acme.com");
    const withoutSite = setup({ install: installed, signIn: signedIn, site: { state: "choosing", sites: [ACME] } });
    expect(atlassianRowDetail(true, withoutSite)).toBe("Atlassian CLI. The setup is not complete.");
    expect(atlassianRowDetail(true, null)).toBe("Atlassian CLI. The setup is not complete.");
  });
});

describe("the sign-in after the install", () => {
  it("starts by itself when the install got done while the person was in the setup", () => {
    expect(startsSignIn(setup({ install: installed }), true)).toBe(true);
  });

  it("waits for the person when they open a setup whose install is done", () => {
    expect(startsSignIn(setup({ install: installed }), false)).toBe(false);
  });

  it("does not start before the install is done, or a second time", () => {
    expect(startsSignIn(setup({ install: { state: "checking" } }), true)).toBe(false);
    expect(startsSignIn(setup({ install: installed, signIn: { state: "starting" } }), true)).toBe(false);
    const expired = setup({
      install: installed,
      signIn: { state: "failed", reason: "expired", message: "The code expired." },
    });
    expect(startsSignIn(expired, true)).toBe(false);
  });
});

describe("the download progress", () => {
  it("shows the received and the total megabytes with a determinate bar", () => {
    const progress = downloadProgress({ state: "downloading", receivedBytes: 42_000_000, totalBytes: 107_000_000 });
    expect(progress.text).toBe("42 of 107 MB");
    expect(progress.percentText).toBe("39%");
    expect(progress.fraction).toBeCloseTo(0.3925, 3);
  });

  it("shows only the received amount, with no bar, when the server sent no length", () => {
    expect(downloadProgress({ state: "downloading", receivedBytes: 42_400_000, totalBytes: null })).toEqual({
      text: "42 MB",
      fraction: null,
      percentText: null,
    });
  });

  it("keeps the bar in its range when the host counts more bytes than the length", () => {
    const progress = downloadProgress({ state: "downloading", receivedBytes: 120_000_000, totalBytes: 107_000_000 });
    expect(progress.fraction).toBe(1);
    expect(progress.percentText).toBe("100%");
  });
});

describe("the time left of a code", () => {
  const expiresAt = "2026-12-01T10:05:00.000Z";
  const at = (iso: string) => Date.parse(iso);

  it("counts the whole seconds to the end", () => {
    expect(secondsLeft(expiresAt, at("2026-12-01T10:00:48.000Z"))).toBe(252);
    expect(secondsLeft(expiresAt, at("2026-12-01T10:04:59.200Z"))).toBe(1);
  });

  it("stops at zero after the end, and for a time that it cannot read", () => {
    expect(secondsLeft(expiresAt, at("2026-12-01T10:09:00.000Z"))).toBe(0);
    expect(secondsLeft("not a time", 0)).toBe(0);
  });

  it("shows minutes and two digits of seconds", () => {
    expect(timeLeftText(252)).toBe("4:12");
    expect(timeLeftText(65)).toBe("1:05");
    expect(timeLeftText(0)).toBe("0:00");
  });
});

describe("the sign-in page", () => {
  it("is a web page only, whatever the host sent", () => {
    expect(isSignInPage("https://id.atlassian.com/login/device?code=7KQ2")).toBe(true);
    expect(isSignInPage("http://id.atlassian.com/login")).toBe(false);
    expect(isSignInPage("tel:+15550100")).toBe(false);
    expect(isSignInPage("solus://settings")).toBe(false);
  });
});

describe("the API token form", () => {
  it("gives the three values without the spaces around them", () => {
    expect(apiTokenValues({ token: " secret ", email: " ada@acme.com ", site: " acme.atlassian.net " })).toEqual({
      token: "secret",
      email: "ada@acme.com",
      site: "acme.atlassian.net",
    });
  });

  it("gives nothing while a value is absent, so Connect stays off", () => {
    expect(apiTokenValues({ token: "", email: "ada@acme.com", site: "acme" })).toBeNull();
    expect(apiTokenValues({ token: "secret", email: "a", site: "acme" })).toBeNull();
    expect(apiTokenValues({ token: "secret", email: "ada@acme.com", site: "  " })).toBeNull();
  });
});

describe("the two servers of Atlassian", () => {
  const entry = (name: string, url: string): CatalogEntry => ({
    id: name,
    kind: "mcp",
    slug: name.toLowerCase(),
    name,
    description: "",
    domain: "atlassian.com",
    categories: [],
    popularity: null,
    url,
  });

  it("knows the CLI server by its Solus address", () => {
    expect(isAtlassianCliServer({ url: "solus:atlassian-cli" })).toBe(true);
    expect(isAtlassianCliServer({ url: "https://mcp.atlassian.com/v1/mcp" })).toBe(false);
  });

  it("finds the Rovo MCP server in the catalog of the host by its address", () => {
    const rovo = entry("Atlassian", "https://mcp.atlassian.com/v1/mcp");
    expect(rovoServerOf([entry("Statuspage", "https://status.example.com/mcp"), rovo])).toBe(rovo);
    expect(rovoServerOf([entry("Statuspage", "https://status.example.com/mcp")])).toBeNull();
  });
});
