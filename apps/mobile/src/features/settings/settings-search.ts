import { foldSearchQuery, rankSearchItems, scoreSearchTerms } from "@solus-mobile/lib/shared/paletteSearch";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

import type { SettingsPageTarget } from "./components/settings-page-targets";

const SETTINGS_SEARCH_TERMS = {
  SettingsAgentProfile: ["skills", "MCP servers", "data connectors", "Atlassian", "model instructions", "Codex tool approvals", "always allow", "revoke"],
  SettingsSolusAccount: [
    msg("services", { $context: "settings search keyword" }),
    msg("sign in", { $context: "settings search keyword" }),
    msg("sign out", { $context: "settings search keyword" }),
    msg("login", { $context: "settings search keyword" }),
    "sync",
    msg("connect", { $context: "settings search keyword" }),
  ],
  SettingsEnvironments: [
    msg("servers", { $context: "settings search keyword" }),
    msg("connections", { $context: "settings search keyword" }),
    msg("pair", { $context: "settings search keyword" }),
    msg("add environment", { $context: "settings search keyword" }),
    msg("remote", { $context: "settings search keyword" }),
    "tailscale",
  ],
  SettingsSharingAccess: [
    "MCP",
    msg("use in another app", { $context: "settings search keyword" }),
    msg("other apps", { $context: "settings search keyword" }),
    msg("connected apps", { $context: "settings search keyword" }),
    msg("connector", { $context: "settings search keyword" }),
    msg("approve a sign-in", { $context: "settings search keyword" }),
    msg("pairing code", { $context: "settings search keyword" }),
  ],
  SettingsNotifications: [
    msg("push", { $context: "settings search keyword" }),
    msg("alerts", { $context: "settings search keyword" }),
    "session completions",
    "session failures",
    msg("live activity", { $context: "settings search keyword" }),
    msg("agent activity", { $context: "settings search keyword" }),
  ],
  SettingsThreadRows: [
    msg("thread list", { $context: "settings search keyword" }),
    msg("layout", { $context: "settings search keyword" }),
    msg("branch", { $context: "settings search keyword" }),
    msg("project name", { $context: "settings search keyword" }),
    msg("environment", { $context: "settings search keyword" }),
    msg("row height", { $context: "settings search keyword" }),
  ],
  SettingsAppearance: [
    msg("theme", { $context: "settings search keyword" }),
    msg("dark mode", { $context: "settings search keyword" }),
    msg("light mode", { $context: "settings search keyword" }),
    msg("colors", { $context: "settings search keyword" }),
    msg("font size", { $context: "settings search keyword" }),
    msg("text size", { $context: "settings search keyword" }),
    msg("code", { $context: "settings search keyword" }),
    msg("diffs", { $context: "settings search keyword" }),
    msg("terminal", { $context: "settings search keyword" }),
    msg("word break", { $context: "settings search keyword" }),
    msg("math", { $context: "settings search keyword" }),
    msg("tool calls in chat", { $context: "settings search keyword" }),
    msg("hide tool calls", { $context: "settings search keyword" }),
    msg("commands edits searches", { $context: "settings search keyword" }),
    msg("work log", { $context: "settings search keyword" }),
    msg("zen", { $context: "settings search keyword" }),
    msg("final answers only", { $context: "settings search keyword" }),
  ],
  SettingsNavigation: [
    msg("tabs", { $context: "settings search keyword" }),
    msg("tab order", { $context: "settings search keyword" }),
    msg("reorder", { $context: "settings search keyword" }),
    msg("hide tabs", { $context: "settings search keyword" }),
    msg("PRs", { $context: "navigation tab, pull requests" }),
    msg("Issues", { $context: "navigation tab, issues from an issue tracker" }),
  ],
  SettingsKeyboard: [
    msg("return key", { $context: "settings search keyword" }),
    msg("send message", { $context: "settings search keyword" }),
    msg("new line", { $context: "settings search keyword" }),
    msg("hardware keyboard", { $context: "settings search keyword" }),
  ],
  SettingsVoice: [
    msg("Raw audio"),
    msg("microphone", { $context: "settings search keyword" }),
    msg("dictation", { $context: "settings search keyword" }),
    msg("transcription", { $context: "settings search keyword" }),
    msg("transcribe on", { $context: "settings search keyword" }),
    msg("transcription model", { $context: "settings search keyword" }),
    msg("this device", { $context: "settings search keyword" }),
    msg("environment", { $context: "settings search keyword" }),
    msg("on-device", { $context: "settings search keyword" }),
    msg("audio input", { $context: "settings search keyword" }),
    msg("preferred microphone", { $context: "settings search keyword" }),
    msg("microphone order", { $context: "settings search keyword" }),
    msg("bluetooth", { $context: "settings search keyword" }),
  ],
  SettingsScheduledTasks: [
    msg("automations", { $context: "settings search keyword" }),
    msg("schedule", { $context: "settings search keyword" }),
    "cron",
    msg("recurring", { $context: "settings search keyword" }),
    msg("webhook", { $context: "settings search keyword" }),
  ],
  SettingsProjectOverview: [
    msg("project", { $context: "settings search keyword" }),
    msg("overview", { $context: "settings search keyword" }),
    msg("checkouts", { $context: "settings search keyword" }),
    msg("delete project", { $context: "settings search keyword" }),
  ],
  SettingsOrganization: [
    msg("language", { $context: "settings search keyword" }),
    msg("locale", { $context: "settings search keyword" }),
    msg("translation", { $context: "settings search keyword" }),
    msg("english", { $context: "settings search keyword" }),
    msg("project grouping", { $context: "settings search keyword" }),
    msg("group projects", { $context: "settings search keyword" }),
    msg("organization", { $context: "settings search keyword" }),
    msg("sidebar", { $context: "settings search keyword" }),
    msg("working section", { $context: "settings search keyword" }),
    msg("new threads", { $context: "settings search keyword" }),
    msg("last project", { $context: "settings search keyword" }),
  ],
  SettingsThreads: [
    msg("default provider", { $context: "settings search keyword" }),
    msg("default model", { $context: "settings search keyword" }),
    msg("reasoning effort", { $context: "settings search keyword" }),
    "claude",
    "codex",
    "antigravity",
    msg("new threads", { $context: "settings search keyword" }),
    msg("default workspace", { $context: "settings search keyword" }),
    msg("default permissions", { $context: "settings search keyword" }),
    msg("access", { $context: "settings search keyword" }),
    msg("response streaming", { $context: "settings search keyword" }),
    msg("preview browser", { $context: "settings search keyword" }),
    msg("browser access", { $context: "settings search keyword" }),
    msg("auto-settle", { $context: "settings search keyword" }),
    msg("settle", { $context: "settings search keyword" }),
    msg("snooze", { $context: "settings search keyword" }),
    msg("usage limits", { $context: "settings search keyword" }),
    msg("auto-resume", { $context: "settings search keyword" }),
    msg("thread behavior", { $context: "settings search keyword" }),
  ],
  SettingsFollowUp: [
    "open at the last user message", "reopen", "scroll", "long replies", "latest prompt",
    "resize image attachments", "photos", "screenshots", "resolution",
    msg("follow-ups", { $context: "settings search keyword" }),
    msg("queue", { $context: "settings search keyword" }),
    msg("steer", { $context: "settings search keyword" }),
    msg("while the agent is running", { $context: "settings search keyword" }),
  ],
  SettingsArchive: [
    msg("archive", { $context: "settings search keyword" }),
    msg("archived", { $context: "settings search keyword" }),
    msg("restore", { $context: "settings search keyword" }),
    msg("unarchive", { $context: "settings search keyword" }),
  ],
  SettingsUsage: [
    msg("usage", { $context: "settings search keyword" }),
    msg("quota", { $context: "settings search keyword" }),
    msg("limits", { $context: "settings search keyword" }),
    msg("rate limit", { $context: "settings search keyword" }),
    msg("remaining", { $context: "settings search keyword" }),
    msg("pace", { $context: "settings search keyword" }),
    "claude",
    "codex",
    "antigravity",
  ],
  SettingsEnvironmentSourceControl: [
    "git",
    msg("pull requests", { $context: "settings search keyword" }),
    msg("co-authors", { $context: "settings search keyword" }),
    msg("agent credits", { $context: "settings search keyword" }),
    msg("default branch", { $context: "settings search keyword" }),
    msg("automatically pull", { $context: "settings search keyword" }),
    msg("clone into host folders", { $context: "settings search keyword" }),
    "ghq",
  ],
  SettingsVault: [
    msg("vault", { $context: "settings search keyword" }),
    msg("secrets", { $context: "settings search keyword" }),
    msg("passwords", { $context: "settings search keyword" }),
    msg("credentials", { $context: "settings search keyword" }),
    msg("api keys", { $context: "settings search keyword" }),
    msg("import", { $context: "settings search keyword" }),
    "1password",
  ],
  SettingsWorktrees: [
    msg("worktree", { $context: "settings search keyword" }),
    msg("branch naming", { $context: "settings search keyword" }),
    msg("branch prefix", { $context: "settings search keyword" }),
    msg("submodules", { $context: "settings search keyword" }),
    msg("start from remote", { $context: "settings search keyword" }),
  ],
  SettingsLabs: [
    msg("beta", { $context: "settings search keyword" }),
    msg("linked environments", { $context: "settings search keyword" }),
    msg("link machine", { $context: "settings search keyword" }),
    msg("fast worktree checkout", { $context: "settings search keyword" }),
    msg("clone cache", { $context: "settings search keyword" }),
  ],
  SettingsEnvironmentMaintenance: [
    msg("updates", { $context: "settings search keyword" }),
    msg("provider updates", { $context: "settings search keyword" }),
    msg("restart", { $context: "settings search keyword" }),
    msg("manage environments", { $context: "settings search keyword" }),
  ],
  SettingsAbout: [
    msg("version", { $context: "settings search keyword" }),
    msg("diagnostics", { $context: "settings search keyword" }),
    msg("client storage", { $context: "settings search keyword" }),
    msg("cache", { $context: "settings search keyword" }),
    msg("legal", { $context: "settings search keyword" }),
    msg("privacy", { $context: "settings search keyword" }),
    msg("terms", { $context: "settings search keyword" }),
    msg("open source licenses", { $context: "settings search keyword" }),
  ],
} satisfies Partial<Record<SettingsPageTarget, readonly string[]>>;
const termsById: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries(SETTINGS_SEARCH_TERMS),
);

export interface SettingsSearchRow {
  readonly id: string;
  readonly label: string;
}

export interface SettingsSearchSection<Row extends SettingsSearchRow> {
  readonly title?: string;
  readonly rows: readonly Row[];
}

export function filterSettingsSections<
  Row extends SettingsSearchRow,
  Section extends SettingsSearchSection<Row>,
>(sections: readonly Section[], query: string, resolve: MessageResolver = m): Section[] {
  const normalizedQuery = foldSearchQuery(query);
  const rows = sections.flatMap((section) =>
    section.rows.map((row) => ({ row, section: section.title })),
  );
  const matched = normalizedQuery
    ? new Set(
        rankSearchItems(rows, ({ row, section }, options) =>
          scoreSearchTerms(
            normalizedQuery,
            [
              row.label,
              ...(section ? [section] : []),
              ...(termsById.get(row.id) ?? []).map((term) => resolve(term)),
            ],
            options,
          ),
        ).map(({ item }) => item.row),
      )
    : null;
  return sections.flatMap((section) => {
    const kept = matched ? section.rows.filter((row) => matched.has(row)) : section.rows;
    return kept.length ? [{ ...section, rows: kept }] : [];
  });
}
