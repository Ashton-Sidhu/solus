import type { chatPreferences } from "../../../lib/chat-preferences.svelte";
import { GRADIENT_THEMES } from "@solus/contracts/gradient-themes";
import { sourceControlWritingOptions } from "@solus/client-core/settings-source-control";
import { settingsDefinitions } from "@solus/client-core/settings-definitions";
import type { SettingCopy } from "@solus/client-core/settings-search";

export interface SettingItem extends SettingCopy {
  id: string
  keywords: string[]
}

const interactions = [
  {
    id: "fileDialog",
    label: "Open chat files in a dialog",
    description: "Preview a file without replacing the pane beside your conversation.",
    keywords: ["file links", "preview", "diff", "panel"],
  },
  {
    id: "selectCode",
    label: "Double-click to select inline code",
    description: "Select the entire snippet, including spaces and punctuation.",
    keywords: ["command", "word", "highlight"],
  },
  {
    id: "copyFile",
    label: "Show Copy file in context menus",
    description: "Paste a local or remote file into other apps from chat or Files.",
    keywords: ["clipboard", "right-click", "download"],
  },
  {
    id: "foldUpdates",
    ...settingsDefinitions["chat.fold-updates"],
    keywords: ["collapse", "hide", "subagent", "sub-agent", "child session", "pull request", "watch", "worked for"],
  },
] satisfies (SettingItem & { id: keyof typeof chatPreferences })[];

export const chatInteractions = interactions.filter((item) =>
  item.id !== "copyFile" || !!globalThis.window?.solusNative?.showLocalFileCopy,
);

export const chatSettings = [
  ...chatInteractions,
  {
    id: "resize-images",
    ...settingsDefinitions["chat.resize-images"],
    keywords: ["resolution", "compression", "upload", "original"],
  },
  {
    id: "auto-open-artifacts",
    ...settingsDefinitions["chat.auto-open-artifacts"],
    keywords: ["pane", "output"],
  },
  {
    id: "artifact-chip-size",
    ...settingsDefinitions["chat.artifact-chip-size"],
    keywords: ["artifacts", "chips", "links", "works", "pull request", "larger", "smaller"],
  },
  {
    id: "open-at-last-message",
    ...settingsDefinitions["chat.open-at-last-message"],
    keywords: ["reopen", "scroll", "history", "latest prompt", "position"],
  },
  {
    id: "response-streaming",
    ...settingsDefinitions["chat.response-streaming"],
    keywords: ["buffered", "text"],
  },
  {
    id: "turn-diff-summary",
    ...settingsDefinitions["chat.turn-diff-summary"],
    keywords: ["transcript"],
  },
  {
    id: "keep-turn-diff-summary",
    ...settingsDefinitions["chat.keep-turn-diff-summary"],
    keywords: ["diff", "history"],
  },
  {
    id: "hide-server-background-work",
    ...settingsDefinitions["chat.hide-server-background-work"],
    keywords: ["running in the background", "dev server", "port", "stop"],
  },
  {
    id: "show-tool-calls",
    ...settingsDefinitions["chat.show-tool-calls"],
    keywords: ["steps", "activity", "transcript", "simple", "hide"],
  },
  {
    id: "collapse-composer",
    ...settingsDefinitions["chat.collapse-composer"],
    keywords: ["composer", "compact", "minimize"],
  },
];

export const sessionSettings = [
  {
    id: "default-model",
    ...settingsDefinitions["sessions.default-model"],
    keywords: ["agent", "provider", "claude", "codex", "opus", "sonnet", "haiku", "gpt", "gemini", "reasoning", "effort", "context window", "fast mode", "model instructions"],
  },
  {
    id: "default-permission",
    ...settingsDefinitions["sessions.default-permission"],
    keywords: ["supervised", "ask", "edits", "auto", "full", "access", "plan"],
  },
  {
    id: "ratelimit",
    ...settingsDefinitions["sessions.rate-limit-behavior"],
    keywords: ["queue", "throttle"],
  },
  {
    id: "completed-retention",
    ...settingsDefinitions["sessions.completed-retention"],
    keywords: ["done", "retention", "history", "shelf", "sidebar", "settled"],
  },
  {
    id: "archive",
    ...settingsDefinitions["sessions.archive"],
    keywords: ["restore", "unarchive", "environment"],
  },
  {
    id: "worker-model",
    ...settingsDefinitions["sessions.worker-model"],
    keywords: ["delegate", "routing", "route", "orchestration", "orchestrator", "agent", "reasoning", "effort"],
  },
  {
    id: "fallback-model",
    ...settingsDefinitions["sessions.fallback-model"],
    keywords: ["delegate", "usage", "limit", "rate limit", "spent", "quota", "backup", "worker"],
  },
  {
    id: "delegation-instructions",
    ...settingsDefinitions["sessions.delegation-instructions"],
    keywords: ["delegate", "delegating", "orchestration", "orchestrator", "workers", "routing", "route", "prompt"],
  },
];

export const generalSettings = [
  {
    id: "text-generation-model",
    ...settingsDefinitions["general.text-generation-model"],
    keywords: ["metadata"],
  },
  {
    id: "projects-base",
    ...settingsDefinitions["general.projects-base"],
    keywords: ["directory", "base", "start", "open", "picker", "path"],
  },
  {
    id: "auto-rename",
    ...settingsDefinitions["general.auto-rename"],
    keywords: ["rename", "title", "tab"],
  },
  { id: "code-editor", ...settingsDefinitions["general.code-editor"], keywords: ["vscode", "ide", "applications"] },
  { id: "terminal", ...settingsDefinitions["general.fallback-terminal"], keywords: ["shell", "command", "console", "tmux", "applications"] },
  { id: "app-shortcuts", ...settingsDefinitions["general.app-shortcuts"], keywords: ["apps", "launcher", "dock", "start menu", "remove", "applications"] },
  {
    id: "app-permissions",
    ...settingsDefinitions["general.section-app-permissions"],
    keywords: ["apps", "menu bar", "tray", "shortcuts", "microphone", "camera", "clipboard", "notifications", "login", "desktop"],
  },
  {
    id: "about",
    ...settingsDefinitions["general.section-about-solus"],
    keywords: ["version", "update", "upgrade", "release", "notes", "restart"],
  },
];


export const appearanceSettings: SettingItem[] = [
  {
    id: "theme",
    ...settingsDefinitions["appearance.section-theme"],
    keywords: ["dark", "light", "appearance", "mode", "system"],
  },
  {
    id: "color-theme",
    ...settingsDefinitions["appearance.section-color-theme"],
    keywords: ["theme", "palette", "colors", "accent", "kyoto", "solus", "dusk", "altitude", "textured", "gradient", "damir", ...GRADIENT_THEMES.flatMap(({ id, label }) => [id, label])],
  },
  {
    id: "custom-css",
    ...settingsDefinitions["appearance.custom-css"],
    keywords: ["theme", "css", "style", "colors", "custom", "restyle"],
  },
  {
    id: "font-family",
    ...settingsDefinitions["appearance.font-family"],
    keywords: ["family", "typeface", "dm sans", "system", "geist", "lora", "serif"],
  },
  { id: "font-size", ...settingsDefinitions["appearance.font-family"], keywords: ["size", "text", "zoom"] },
  {
    id: "conversation-width",
    ...settingsDefinitions["appearance.conversation-width"],
    keywords: ["chat", "transcript", "column", "full", "layout"],
  },
  {
    id: "sidebar-view",
    ...settingsDefinitions["appearance.sidebar-view"],
    keywords: ["projects", "working"],
  },
  {
    id: "sky-scene",
    ...settingsDefinitions["appearance.sky-scene"],
    keywords: ["sky", "dawn", "dusk", "night", "sunset", "sunrise", "header", "decoration"],
  },
  {
    id: "sidebar-sky",
    ...settingsDefinitions["appearance.sidebar-sky"],
    keywords: ["header", "art", "decoration", "gradient", "stars"],
  },
  {
    id: "draft-mark",
    ...settingsDefinitions["appearance.draft-mark"],
    keywords: ["logo", "halftone", "draft", "composer", "background", "decoration"],
  },
  {
    id: "sidebar-places",
    ...settingsDefinitions["appearance.sidebar-places"],
    keywords: ["places", "column", "pin", "apps", "hide", "restore", "reset", "navigation", "order", "reorder", "workspace", "automations", "insights", "pull requests", "issues", "tasks"],
  },
  {
    id: "sidebar-rows",
    ...settingsDefinitions["appearance.sidebar-rows"],
    keywords: ["row", "rows", "layout", "card", "line", "lines", "title", "wrap", "branch", "host", "project", "status", "pull request", "hide", "order", "reorder", "hover", "actions", "pin", "snooze", "wake", "archive", "done", "reopen", "rename", "unread", "fork", "tooltip"],
  },
  {
    id: "sidebar-motion",
    ...settingsDefinitions["appearance.sidebar-motion"],
    keywords: ["motion", "speed", "duration", "slide", "fade", "ms"],
  },
  {
    id: "project-panel-items",
    ...settingsDefinitions["appearance.project-panel-items"],
    keywords: ["rail", "hide", "host", "resources", "cpu", "memory", "disk", "checkout", "worktree", "reorder", "environment", "git", "repositories", "goal", "agents", "webhooks", "terminal", "usage", "browser"],
  },
  {
    id: "reply-opacity",
    ...settingsDefinitions["appearance.reply-opacity"],
    keywords: ["assistant", "message", "contrast", "fade", "transcript"],
  },
  {
    id: "font-smoothing",
    ...settingsDefinitions["appearance.font-smoothing"],
    keywords: ["antialiased"],
  },
  {
    id: "prompt-font-family",
    ...settingsDefinitions["appearance.prompt-font-family"],
    keywords: ["composer", "input", "draft", "family", "typeface"],
  },
  {
    id: "prompt-font-size",
    ...settingsDefinitions["appearance.prompt-font-family"],
    keywords: ["composer", "input", "draft", "size"],
  },
  {
    id: "document-font-family",
    ...settingsDefinitions["appearance.document-font-family"],
    keywords: ["family", "typeface", "writing", "prose"],
  },
  {
    id: "document-font-size",
    ...settingsDefinitions["appearance.document-font-family"],
    keywords: ["size", "writing", "prose"],
  },
  {
    id: "code-font-family",
    ...settingsDefinitions["appearance.code-font-family"],
    keywords: ["mono", "monospace", "typeface", "sf mono", "geist", "fira", "jetbrains", "cascadia"],
  },
  {
    id: "code-font-size",
    ...settingsDefinitions["appearance.code-font-family"],
    keywords: ["size", "mono"],
  },
  {
    id: "installed-fonts",
    ...settingsDefinitions["appearance.section-installed-fonts"],
    keywords: ["typeface", "override", "local"],
  },
];


export const reviewSettings: SettingItem[] = [
  { id: "review-generate-on-open", ...settingsDefinitions["review.review-generate-on-open"], keywords: ["automatic"] },
  { id: "review-warming", ...settingsDefinitions["review.review-warming"], keywords: ["background", "prefetch"] },
  { id: "review-agent", ...settingsDefinitions["review.review-agent"], keywords: ["code review", "backend", "claude", "codex"] },
  { id: "review-model", ...settingsDefinitions["review.review-model"], keywords: ["code review", "llm"] },
  { id: "review-reasoning", ...settingsDefinitions["review.review-reasoning"], keywords: ["thinking", "code review"] },
  { id: "review-saved-reviews", ...settingsDefinitions["review.review-saved-reviews"], keywords: ["agent review", "prompt", "template", "pull request"] },
  { id: "review-instructions", ...settingsDefinitions["review.review-instructions"], keywords: ["prompt", "custom"] },
  { id: "review-lenses", ...settingsDefinitions["review.review-lenses"], keywords: ["review", "artifact", "visualize", "custom"] },
];


export const toolSettings: SettingItem[] = [
  { id: "codex-approvals", ...settingsDefinitions["tools.codex-approvals"], keywords: ["always allow", "revoke", "reset", "permissions"] },
  { id: "code-intel", ...settingsDefinitions["tools.section-code-intelligence"], keywords: ["scip", "index", "definition", "references", "symbol", "navigation", "typescript", "python", "go", "rust"] },
];

export const experimentalSettings = [
  { id: "auto-voice", ...settingsDefinitions["experimental.auto-voice"], keywords: ["dictation", "automatic", "listen", "beta"] },
];

export const telemetrySettings = [
  { id: "export", ...settingsDefinitions["telemetry.export"], keywords: ["otel", "opentelemetry", "otlp", "enable", "collector"] },
  { id: "endpoint", ...settingsDefinitions["telemetry.endpoint"], keywords: ["otel", "headers", "auth", "token", "api key"] },
  { id: "metrics", ...settingsDefinitions["telemetry.signals-metrics"], keywords: ["otel", "otlp", "signal"] },
  { id: "signals", ...settingsDefinitions["telemetry.signals"], keywords: ["otel", "otlp", "metrics", "signal"] },
];

export const webhookHostSearchWords = ["webhook", "hold", "offline"];

export const accountSearchWords = ["account", "sync", "personal", "cloud", "sign", "devices", "conflict", "clear", "profile", "copy", "address", "self-hosted"];

export const agentProfileSearchWords = ["agent profile", "profile", "instructions", "extra", "system prompt", "custom", "subagents", "commands", "prompts", "skills", "mcp", "servers", "conflict"];

export const organizationSearchWords = ["organization", "organizations", "owner", "member", "members", "invite", "role", "rename", "cloud hosts", "personal hosts", "leave", "insights", "service", "services", "revoke"];

export const mcpSearchWords = ["mcp", "server", "catalog", "integrations.sh", "remote tools", "connector"];

export const retentionSearchWords = ["automation", "archived", "recording", "video", "delete", "retention", "days", "history", "session copies", "transcript", "disk space"];
export const appHostSearchWords = ["app", "published", "publish", "tailscale", "tailnet", "auth key"];
export const hostSearchWords = [...retentionSearchWords, ...webhookHostSearchWords, ...appHostSearchWords];

export const analyticsSearchWords = ["analytics", "telemetry", "tracking", "privacy", "data", "consent", "usage"];

export const policySearchWords = ["policy", "managed", "mdm", "lock", "permission", "limit", "insights", "host policy", "export", "import", "mobileconfig", "registry"];

export const webhooksSearchWords = ["webhook", "hook", "github", "sender", "delivery", "deliveries", "url", "trigger", "event", "organization", "admin"];

export const vaultSearchWords = ["vault", "secret", "secrets", "credential", "credentials", "password", "passwords", "token", "api key", "1password", "onepassword", "import", "csv", "keychain", "keyring"];

export const sharingSearchWords = ["sharing", "access", "shared sessions", "guest links", "share link", "stop sharing", "mcp", "outside apps", "other apps", "connect an app", "authorized clients", "connected apps", "approve", "sign-in", "pairing", "pair code", "paired devices", "devices", "revoke", "network", "remote access", "tailscale"];

export const solusCloudSearchWords = ["solus cloud", "cloud", "cloud host", "cloud hosts", "create cloud host", "new cloud host", "cloud machine", "team access"];

export const usageSearchWords = ["usage", "quota", "limits", "rate limit", "remaining", "left", "pace", "reset", "claude", "codex", "antigravity", "subscription", "harness"];


export const sourceControlSettings: SettingItem[] = [
  { id: "github", ...settingsDefinitions["source-control.github"], keywords: [] },
  { id: "writing", ...settingsDefinitions["source-control.commit-and-pull-request-writing"], keywords: ["commit message", "pr description", "merge request", ...Object.values(sourceControlWritingOptions).flatMap((option) => [option.label, option.description])] },
  { id: "templates", ...settingsDefinitions["source-control.follow-pull-request-templates"], keywords: [] },
  { id: "writer-model", ...settingsDefinitions["source-control.source-control-writer-model"], keywords: [] },
  { id: "branch-names", ...settingsDefinitions["source-control.branch-names"], keywords: ["worktree", "branch naming"] },
  { id: "managed-worktrees", ...settingsDefinitions["source-control.managed-worktrees"], keywords: ["worktree", "delete", "clean up", "automatic cleanup", "disk space"] },
  { id: "project-branch-names", ...settingsDefinitions["source-control.override-branch-names"], keywords: ["worktree"] },
  { id: "project-project-names", ...settingsDefinitions["source-control.override-project-names"], keywords: ["project", "naming"] },
  { id: "copied-files", ...settingsDefinitions["source-control.files-copied-to-other-hosts"], keywords: [] },
];

export const settingsByPage = {
  "source-control": sourceControlSettings,
  chat: chatSettings,
  sessions: sessionSettings,
  general: generalSettings,
  appearance: appearanceSettings,
  review: reviewSettings,
  tools: toolSettings,
  experimental: experimentalSettings,
  telemetry: telemetrySettings,
} satisfies Record<string, readonly SettingItem[]>;
