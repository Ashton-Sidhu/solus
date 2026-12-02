import {
  ATLASSIAN_CLI_SERVER_ADDRESS,
  type AtlassianCliInstallStep,
  type AtlassianCliSetup,
  type AtlassianCliSite,
} from "@solus/contracts/atlassian-cli";
import type { CatalogEntry, Integration } from "@solus/contracts/integration-types";
import { urlHost } from "@solus-mobile/features/settings/integrations";

/**
 * The setup of the Atlassian CLI server as the phone shows it
 * (docs/plans/atlassian-cli-server.md §13 and §15): the step list of a setup
 * record, the progress text of the download, and the time left of a code. The
 * host owns the record; these answers only read it.
 */

/** The server record that runs Atlassian's CLI, among the person's MCP servers of a host. */
export function isAtlassianCliServer(integration: Pick<Integration, "url">): boolean {
  return integration.url === ATLASSIAN_CLI_SERVER_ADDRESS;
}

/** The copy with the highest revision. With the same revision, `next` is the later one. */
export function newestSetup(
  held: AtlassianCliSetup | null,
  next: AtlassianCliSetup | null,
): AtlassianCliSetup | null {
  if (!held || !next) return next ?? held;
  return next.revision >= held.revision ? next : held;
}

// ─── Steps ───

export type SetupStepKey = "install" | "signIn" | "site";

/** `current`: the step that the person is at. `failed`: that step, stopped with a message. */
export type SetupStepState = "done" | "current" | "failed" | "next";

export interface SetupStepRow {
  readonly key: SetupStepKey;
  readonly state: SetupStepState;
  readonly title: string;
  /** The second line of a step that is done or not started. The current step shows its own content. */
  readonly detail: string | null;
}

const STEP_ORDER = ["install", "signIn", "site"] as const satisfies readonly SetupStepKey[];

/** The first step that is not done. Null when the setup is complete. */
export function currentStepKey(setup: AtlassianCliSetup): SetupStepKey | null {
  return STEP_ORDER.find((key) => setup[key].state !== "done") ?? null;
}

/** True when a step stopped with a message for the person. A sign-in that the person cancelled did not. */
function hasStopped(setup: AtlassianCliSetup, key: SetupStepKey): boolean {
  if (key === "signIn") return setup.signIn.state === "failed" && setup.signIn.reason !== "cancelled";
  return setup[key].state === "failed";
}

/** The host name of a site, such as `acme.atlassian.net`. */
export function siteHost(site: Pick<AtlassianCliSite, "url">): string {
  return urlHost(site.url);
}

const STEP_TITLES = { install: "Install", signIn: "Sign in", site: "Choose site" } as const;

const NEXT_DETAILS = {
  install: "Solus downloads Atlassian's CLI to the host.",
  signIn: "With a code at Atlassian.",
  site: "Only when your account has more than one.",
} as const;

function doneRow(setup: AtlassianCliSetup, key: SetupStepKey): Pick<SetupStepRow, "title" | "detail"> {
  if (key === "install" && setup.install.state === "done") {
    return { title: `CLI ${setup.install.version} installed`, detail: null };
  }
  if (key === "signIn" && setup.signIn.state === "done") {
    return {
      title: `Connected as ${setup.signIn.account}`,
      detail: setup.signIn.method === "oauth" ? "Signed in with OAuth" : "Signed in with an API token",
    };
  }
  if (key === "site" && setup.site.state === "done") {
    return { title: siteHost(setup.site.site), detail: setup.site.site.name };
  }
  return { title: STEP_TITLES[key], detail: null };
}

/** The three steps in their order. Only the first step that is not done is `current` or `failed`. */
export function setupStepRows(setup: AtlassianCliSetup): SetupStepRow[] {
  const current = currentStepKey(setup);
  return STEP_ORDER.map((key) => {
    if (setup[key].state === "done") return { key, state: "done", ...doneRow(setup, key) };
    if (key !== current) return { key, state: "next", title: STEP_TITLES[key], detail: NEXT_DETAILS[key] };
    return { key, state: hasStopped(setup, key) ? "failed" : "current", title: STEP_TITLES[key], detail: null };
  });
}

/** What the server row of the settings page says below "Atlassian". */
export function atlassianRowDetail(hasServer: boolean, setup: AtlassianCliSetup | null): string {
  if (!hasServer) return "Rovo MCP server or Atlassian CLI";
  if (setup && currentStepKey(setup) === null && setup.signIn.state === "done") {
    return `Atlassian CLI. Connected as ${setup.signIn.account}`;
  }
  return "Atlassian CLI. The setup is not complete.";
}

/**
 * The sign-in starts by itself only when the install got done while the
 * person was in the setup (§13.2). A setup that the person opens later, with
 * the install done, waits for their tap.
 */
export function startsSignIn(setup: AtlassianCliSetup, continuesSetup: boolean): boolean {
  return continuesSetup && setup.install.state === "done" && setup.signIn.state === "waiting";
}

// ─── Install progress ───

const BYTES_IN_MEGABYTE = 1_000_000;

function megabytes(bytes: number): number {
  return Math.round(bytes / BYTES_IN_MEGABYTE);
}

export interface DownloadProgress {
  /** "42 of 107 MB", or "42 MB" when the server sent no length. */
  readonly text: string;
  /** From 0 to 1. Null when the server sent no length: the step then shows no bar. */
  readonly fraction: number | null;
  /** "39%", with the bar. */
  readonly percentText: string | null;
}

export function downloadProgress(
  step: Extract<AtlassianCliInstallStep, { state: "downloading" }>,
): DownloadProgress {
  const received = megabytes(step.receivedBytes);
  if (step.totalBytes === null || step.totalBytes <= 0) {
    return { text: `${received} MB`, fraction: null, percentText: null };
  }
  const fraction = Math.max(0, Math.min(1, step.receivedBytes / step.totalBytes));
  return {
    text: `${received} of ${megabytes(step.totalBytes)} MB`,
    fraction,
    percentText: `${Math.floor(fraction * 100)}%`,
  };
}

// ─── The code ───

/** The whole seconds until `expiresAt` (an ISO-8601 instant). Zero when it passed or cannot be read. */
export function secondsLeft(expiresAt: string, nowMs: number): number {
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.ceil((end - nowMs) / 1000));
}

/** "4:12" for 252 seconds. */
export function timeLeftText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The phone opens only a web page for the sign-in, whatever the host sent. */
export function isSignInPage(url: string): boolean {
  return /^https:\/\/[^\s/]+/i.test(url);
}

// ─── The API token ───

export interface ApiTokenDraft {
  readonly token: string;
  readonly email: string;
  readonly site: string;
}

/** The three values as the request takes them, or null while one is absent. */
export function apiTokenValues(draft: ApiTokenDraft): ApiTokenDraft | null {
  const values = { token: draft.token.trim(), email: draft.email.trim(), site: draft.site.trim() };
  if (values.token.length === 0 || values.email.length < 3 || values.site.length === 0) return null;
  return values;
}

// ─── The Rovo MCP server ───

const ROVO_SERVER_HOST = "mcp.atlassian.com";

/** Atlassian's own MCP server among the catalog entries of a host. Null when the catalog does not list it. */
export function rovoServerOf(entries: readonly CatalogEntry[]): CatalogEntry | null {
  return entries.find((entry) => urlHost(entry.url).toLowerCase() === ROVO_SERVER_HOST) ?? null;
}
