import {
  ATLASSIAN_CLI_SERVER_ADDRESS,
  type AtlassianCliInstallStep,
  type AtlassianCliSetup,
  type AtlassianCliSite,
} from "@solus/contracts/atlassian-cli";
import type { CatalogEntry, Integration } from "@solus/contracts/integration-types";
import { urlHost } from "@solus-mobile/features/settings/integrations";


export function isAtlassianCliServer(integration: Pick<Integration, "url">): boolean {
  return integration.url === ATLASSIAN_CLI_SERVER_ADDRESS;
}

export function newestSetup(
  held: AtlassianCliSetup | null,
  next: AtlassianCliSetup | null,
): AtlassianCliSetup | null {
  if (!held || !next) return next ?? held;
  return next.revision >= held.revision ? next : held;
}


export type SetupStepKey = "install" | "signIn" | "site";

export type SetupStepState = "done" | "current" | "failed" | "next";

export interface SetupStepRow {
  readonly key: SetupStepKey;
  readonly state: SetupStepState;
  readonly title: string;
  readonly detail: string | null;
}

const STEP_ORDER = ["install", "signIn", "site"] as const satisfies readonly SetupStepKey[];

export function currentStepKey(setup: AtlassianCliSetup): SetupStepKey | null {
  return STEP_ORDER.find((key) => setup[key].state !== "done") ?? null;
}

function hasStopped(setup: AtlassianCliSetup, key: SetupStepKey): boolean {
  if (key === "signIn") return setup.signIn.state === "failed" && setup.signIn.reason !== "cancelled";
  return setup[key].state === "failed";
}

export function siteHost(site: Pick<AtlassianCliSite, "url">): string {
  return urlHost(site.url);
}

const STEP_TITLES = { install: "Install", signIn: "Sign in", site: "Choose site" } as const;

const NEXT_DETAILS = {
  install: null,
  signIn: "In your browser.",
  site: "The site agents use.",
} as const;

function doneRow(setup: AtlassianCliSetup, key: SetupStepKey): Pick<SetupStepRow, "title" | "detail"> {
  if (key === "install" && setup.install.state === "done") {
    return { title: `CLI ${setup.install.version} installed`, detail: null };
  }
  if (key === "signIn" && setup.signIn.state === "done") {
    return {
      title: `Connected as ${setup.signIn.account}`,
      detail: setup.signIn.method === "oauth" ? null : "With an API token",
    };
  }
  if (key === "site" && setup.site.state === "done") {
    return { title: siteHost(setup.site.site), detail: setup.site.site.name };
  }
  return { title: STEP_TITLES[key], detail: null };
}

export function setupStepRows(setup: AtlassianCliSetup): SetupStepRow[] {
  const current = currentStepKey(setup);
  return STEP_ORDER.map((key) => {
    if (setup[key].state === "done") return { key, state: "done", ...doneRow(setup, key) };
    if (key !== current) return { key, state: "next", title: STEP_TITLES[key], detail: NEXT_DETAILS[key] };
    return { key, state: hasStopped(setup, key) ? "failed" : "current", title: STEP_TITLES[key], detail: null };
  });
}

export function atlassianRowDetail(hasServer: boolean, setup: AtlassianCliSetup | null): string {
  if (!hasServer) return "Rovo MCP server or Atlassian CLI";
  if (setup && currentStepKey(setup) === null && setup.signIn.state === "done") {
    return `Atlassian CLI. Connected as ${setup.signIn.account}`;
  }
  return "Atlassian CLI. The setup is not complete.";
}

export function startsSignIn(setup: AtlassianCliSetup, continuesSetup: boolean): boolean {
  return continuesSetup && setup.install.state === "done" && setup.signIn.state === "waiting";
}


const BYTES_IN_MEGABYTE = 1_000_000;

function megabytes(bytes: number): number {
  return Math.round(bytes / BYTES_IN_MEGABYTE);
}

export interface DownloadProgress {
  readonly text: string;
  readonly fraction: number | null;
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


export function secondsLeft(expiresAt: string, nowMs: number): number {
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.ceil((end - nowMs) / 1000));
}

export function timeLeftText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function isSignInPage(url: string): boolean {
  return /^https:\/\/[^\s/]+/i.test(url);
}


export interface ApiTokenDraft {
  readonly token: string;
  readonly email: string;
  readonly site: string;
}

export function apiTokenValues(draft: ApiTokenDraft): ApiTokenDraft | null {
  const values = { token: draft.token.trim(), email: draft.email.trim(), site: draft.site.trim() };
  if (values.token.length === 0 || values.email.length < 3 || values.site.length === 0) return null;
  return values;
}


const ROVO_SERVER_HOST = "mcp.atlassian.com";

export function rovoServerOf(entries: readonly CatalogEntry[]): CatalogEntry | null {
  return entries.find((entry) => urlHost(entry.url).toLowerCase() === ROVO_SERVER_HOST) ?? null;
}
