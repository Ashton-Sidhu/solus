import { githubSetting } from './settings-source-control'
import type { SettingCopy } from './settings-search'

export const settingsDefinitions = {
  "chat.section-conversation": {
    label: "Conversation",
  },
  "chat.open-at-last-message": {
    label: "Open at the last user message",
    description: "Read long replies from the start. If you scrolled up, keep your place.",
  },
  "chat.response-streaming": {
    label: "Response streaming",
    description: "Show paragraphs and code blocks as they finish, or wait for each segment.",
  },
  "chat.resize-images": {
    label: "Resize image attachments",
    description: "Limit photos and screenshots to 2,000 pixels on the longest side on this device. Larger files may still shrink to fit the 10 MB upload limit.",
  },
  "chat.turn-diff-summary": {
    label: "Show changed files after turns",
    description: "Show a diff summary after each turn.",
  },
  "chat.keep-turn-diff-summary": {
    label: "Keep changed files on earlier turns",
    description: "Off shows the summary for the latest turn only.",
  },
  "chat.hide-server-background-work": {
    label: "Hide background row for servers",
    description: "Show servers the agent left running in Running servers only.",
  },
  "chat.auto-open-artifacts": {
    label: "Open artifacts automatically",
    description: "Open Threads beside the conversation when new artifacts arrive.",
  },
  "chat.artifact-chip-size": {
    label: "Artifact chip size",
    description: "Size of the chips under a reply.",
  },
  "chat.show-tool-calls": {
    label: "Show tool calls",
    description: "Off shows only the agent's messages, questions, and cards.",
  },
  "chat.collapse-composer": {
    label: "Collapse the input bar when idle",
    description: "Hide the toolbar until the input bar has focus.",
  },
  "general.section-workspace": {
    label: "Workspace",
  },
  "general.projects-base": {
    label: "Projects folder",
    description: "Where new projects are created and clones land.",
  },
  "general.text-generation-model": {
    label: "Text-generation model",
    description: "Session names and short background writing for your work.",
  },
  "general.auto-rename": {
    label: "Name sessions automatically",
    description: "Summarize the first prompt into a short session name.",
  },
  "general.section-applications": {
    label: "Applications",
  },
  "general.code-editor": {
    label: "Code editor",
    description: "Where “Open in editor” sends files.",
  },
  "general.fallback-terminal": {
    label: "Fallback terminal",
  },
  "general.app-shortcuts": {
    label: "App shortcuts",
    description: "Apps that open from this computer's app list.",
  },
  "general.section-app-permissions": {
    label: "App permissions",
    description: "What each app may do in its own window.",
  },
  "general.section-about-solus": {
    label: "About Solus",
  },
  "general.version": {
    label: "Version",
  },
  "general.coding-providers": {
    label: "Coding providers",
  },
  "general.download-updates-automatically": {
    label: "Download updates automatically",
    description: "Download updates when found. You choose when to restart.",
  },
  "sessions.section-new-sessions": {
    label: "New sessions",
  },
  "sessions.default-model": {
    label: "Default model",
    description: "Choose the model and reasoning level for new sessions. Changes in a session stay there.",
  },
  "sessions.default-permission": {
    label: "Default permission mode",
    description: "Mode for new sessions. Existing sessions keep theirs.",
  },
  "sessions.section-sessions": {
    label: "Sessions",
  },
  "sessions.section-delegation": {
    label: "Delegation",
  },
  "sessions.worker-model": {
    label: "Default worker model",
    description: "For child sessions started without a provider or model.",
  },
  "sessions.fallback-model": {
    label: "Fallback model",
    description: "Replaces the default for agent-started sessions when its provider is out of usage.",
  },
  "sessions.delegation-instructions": {
    label: "Delegation instructions",
    description: "Extra guidance for agents when they delegate work.",
  },
  "sessions.completed-retention": {
    label: "Completed sessions",
    description: "Days to keep settled sessions on the Completed shelf.",
  },
  "sessions.archive": {
    label: "Archived sessions",
    description: "Search by title, project name, folder path, or host name.",
  },
  "sessions.rate-limit-behavior": {
    label: "Rate limit behavior",
    description: "What runs do at a provider rate limit, on every host.",
  },
  "appearance.section-theme": {
    label: "Theme",
  },
  "appearance.section-color-theme": {
    label: "Color theme",
    description: "Pick a palette for light and dark mode. They can differ.",
  },
  "appearance.section-layout": {
    label: "Layout",
  },
  "appearance.section-custom-theme": {
    label: "Custom theme",
  },
  "appearance.custom-css": {
    label: "Custom CSS",
    description: "Restyles Solus on desktop and web. Cannot load files.",
  },
  "appearance.conversation-width": {
    label: "Conversation width",
    description: "Maximum width of messages.",
  },
  "appearance.sidebar-view": {
    label: "Sidebar view",
    description: "Group sessions by status, or in one folder per project.",
  },
  "appearance.sidebar-places": {
    label: "Sidebar places",
    description: "Choose and order the places and pinned apps.",
  },
  "appearance.sidebar-rows": {
    label: "Session rows",
    description: "Lines, items, hover actions, and tooltip of sidebar sessions.",
  },
  "appearance.sidebar-motion": {
    label: "Sidebar animation",
    description: "Length in milliseconds. 0 turns it off.",
  },
  "appearance.project-panel-items": {
    label: "Project panel",
    description: "Sections and rows to show in the panel.",
  },
  "appearance.section-sky": {
    label: "Sky",
  },
  "appearance.sky-scene": {
    label: "Scene",
    description: "Follow the time of day, or keep one scene.",
  },
  "appearance.sidebar-sky": {
    label: "Sky in the sidebar",
    description: "The picture behind the sidebar title bar.",
  },
  "appearance.draft-mark": {
    label: "Mark on the new-tab home",
    description: "The dotted Solus mark behind a new session's input bar.",
  },
  "appearance.section-typography": {
    label: "Typography",
  },
  "appearance.font-family": {
    label: "Interface font",
    description: "Everything outside code blocks and diffs.",
  },
  "appearance.prompt-font-family": {
    label: "Prompt font",
    description: "The prompt box only. Mono works well.",
  },
  "appearance.document-font-family": {
    label: "Document font",
    description: "Document and plan editors.",
  },
  "appearance.code-font-family": {
    label: "Code font",
    description: "Diffs and code blocks.",
  },
  "appearance.reply-opacity": {
    label: "Reply text opacity",
    description: "Strength of reply text, except headings.",
  },
  "appearance.font-smoothing": {
    label: "Font smoothing",
    description: "Thinner grayscale smoothing than the macOS default.",
  },
  "appearance.section-installed-fonts": {
    label: "Installed fonts",
    description: "These fonts apply to this device only.",
  },
  "review.section-automation": {
    label: "Automation",
  },
  "review.review-generate-on-open": {
    label: "Generate PR guides on open",
    description: "Run the review agent when an opened PR has no cached guide.",
  },
  "review.review-warming": {
    label: "Warm review guides",
    description: "Prepare guides and worktrees for top PRs.",
  },
  "review.section-model": {
    label: "Model",
  },
  "review.review-agent": {
    label: "Review companion agent",
    description: "Agent that reviews the diff.",
  },
  "review.review-model": {
    label: "Review companion model",
    description: "Model the review agent uses.",
  },
  "review.review-reasoning": {
    label: "Review companion reasoning",
    description: "Reasoning effort the review agent uses.",
  },
  "review.section-agent-reviews": {
    label: "Agent reviews",
  },
  "review.review-saved-reviews": {
    label: "Saved reviews",
    description: "Prompts for the Agent review menu of a pull request, in this order.",
  },
  "review.section-customization": {
    label: "Customization",
  },
  "review.review-instructions": {
    label: "Review guide instructions",
    description: "Added to every review guide, with any skill instructions.",
  },
  "review.section-lenses": {
    label: "Lenses",
  },
  "review.review-lenses": {
    label: "Saved lenses",
    description: "Prompts for the Lens tab. Combine up to four in one lens.",
  },
  "tools.codex-approvals": {
    label: "Codex tool approvals",
    description: "Your project approvals for built-in Solus tools on this host. Revoke an approval to ask again on the next call.",
  },
  "tools.section-code-intelligence": {
    label: "Code intelligence",
  },
  "experimental.section-voice": {
    label: "Voice",
  },
  "experimental.auto-voice": {
    label: "Auto voice mode",
  },
  "telemetry.section-opentelemetry": {
    label: "OpenTelemetry",
  },
  "telemetry.export": {
    label: "Export telemetry",
  },
  "telemetry.endpoint": {
    label: "Collector endpoint",
    description: "Root OTLP/HTTP URL, such as https://otlp.example.com. Solus adds /v1/traces.",
  },
  "telemetry.section-signals": {
    label: "Signals",
  },
  "telemetry.signals": {
    label: "Traces and logs",
    description: "All spans and structured logs. Same trace ids as Insights.",
  },
  "telemetry.signals-metrics": {
    label: "Metrics",
    description: "Duration histograms recorded by timed operations.",
  },
  "telemetry.section-usage-analytics": {
    label: "Usage analytics",
  },
  "telemetry.share-anonymous-analytics-from-this-device": {
    label: "Share anonymous analytics from this device",
  },
  "source-control.section-project-worktrees": {
    label: "Project worktrees",
    description: "These settings apply to this project only.",
  },
  "source-control.section-source-control-providers": {
    label: "Source control providers",
  },
  "source-control.github": githubSetting,
  "source-control.section-commits-pull-requests": {
    label: "Commits & pull requests",
  },
  "source-control.commit-and-pull-request-writing": {
    label: "Commit and pull request writing",
  },
  "source-control.follow-pull-request-templates": {
    label: "Follow pull-request templates",
    description: "Use the repository's PR template when there is one.",
  },
  "source-control.source-control-writer-model": {
    label: "Source-control writer model",
    description: "Model for commits, PRs, and branch names. Off uses the text-generation model.",
  },
  "source-control.section-worktrees": {
    label: "Worktrees",
  },
  "source-control.branch-names": {
    label: "Branch names",
  },
  "source-control.managed-worktrees": {
    label: "Solus worktrees",
    description: "Project copies that sessions work in. Delete one to free space.",
  },
  "source-control.override-branch-names": {
    label: "Override branch names",
    description: "Saved in .solus/config.json, so you can commit it.",
  },
  "source-control.project-branch-names": {
    label: "Project branch names",
  },
  "source-control.override-project-names": {
    label: "Project names for this folder",
    description: "For projects formed from this folder. Saved in .solus/config.json.",
  },
  "projects.project-names": {
    label: "Project names",
  },
  "source-control.files-copied-to-other-hosts": {
    label: "Files copied to other hosts",
    description: "Run on copies the ignored files in .worktreeinclude, like .env.",
  },
  "account.section-account": {
    label: "Account",
  },
  "account.not-signed-in": {
    label: "Not signed in",
    description: "Your settings are kept on your host. Sign in to use them on every host and device.",
  },
  "account.cloud-address": {
    label: "Solus Cloud address",
    description: "Change this only if your organization hosts its own.",
  },
  "account.section-hosts": {
    label: "Your hosts",
    description: "A host syncs to your account only when you connect it.",
  },
  "account.section-sync": {
    label: "Sync",
    description: "Device settings, host settings, and credentials never sync.",
  },
  "account.settings-and-agent-profile": {
    label: "Settings and agent profile",
  },
  "account.section-reset-sync": {
    label: "Reset sync",
    description: "Replaces the copy in your account. Use only when that copy is wrong.",
  },
  "account.synced-settings": {
    label: "Synced settings",
    description: "Your other devices take the new copy.",
  },
  "account.synced-agent-profile": {
    label: "Synced agent profile",
  },
  "organization.section-organization": {
    label: "Organization",
  },
  "organization.name": {
    label: "Name",
    description: "Shown to members and on invitations.",
  },
  "organization.url": {
    label: "URL",
    description: "Used in links to this organization. A rename keeps it.",
  },
  "organization.role": {
    label: "Your role",
  },
  "organization.section-members": {
    label: "Members",
  },
  "organization.section-hosts": {
    label: "Hosts",
    description: "Where members run this organization's work.",
  },
  "organization.allow-cloud-hosts": {
    label: "Allow cloud hosts",
    description: "Members can create cloud hosts, add organization machines, and run work on them.",
  },
  "organization.default-packages": {
    label: "Default packages",
    description: "The apt packages a new cloud host starts with.",
  },
  "organization.default-setup-script": {
    label: "Default setup script",
    description: "The script a new cloud host runs when it starts.",
  },
  "organization.services": {
    label: "Services",
    description: "The outside services that work for you. See and revoke them in the Solus console.",
  },
  "organization.leave": {
    label: "Leave organization",
    description: "Its hosts leave your reach. Hosts you shared stop being shared.",
  },
  "organization.delete": {
    label: "Delete organization",
    description: "Removes it for everyone. Delete its cloud host first.",
  },
  "organization.policy": {
    label: "Policy",
    description: "Insights, limits, and locked settings of each organization's work.",
  },
  "voice.section-microphone": {
    label: "Composer microphone",
  },
  "voice.raw-audio": {
    label: "Raw audio",
    description: "Attach a recording to the draft on this device when the model accepts audio. Other models use dictation.",
  },
  "voice.section-dictation": {
    label: "Dictation",
  },
  "voice.auto-send-transcripts": {
    label: "Auto-send transcripts",
    description: "Send voice messages as soon as they are transcribed.",
  },
  "voice.silence-threshold": {
    label: "Silence threshold",
    description: "Wait after you stop speaking before sending.",
  },
  "voice.section-model": {
    label: "Model",
  },
  "voice.voice-model": {
    label: "Voice model",
  },
  "voice.section-custom-dictionary": {
    label: "Custom dictionary",
    description: "Correct a word's spelling. In Heard as, add what dictation writes.",
  },
  "integrations.section-connections": {
    label: "Connections",
  },
  "integrations.github": githubSetting,
  "integrations.google-drive": {
    label: "Google Drive",
  },
  "integrations.atlassian": {
    label: "Atlassian",
  },
  "integrations.linear": {
    label: "Linear",
  },
  "providers.section-instance": {
    label: "Instance",
  },
  "providers.display-name": {
    label: "Display name",
  },
  "providers.enabled": {
    label: "Enabled",
    description: "A disabled instance refuses new turns. Running turns can finish.",
  },
  "providers.section-runtime": {
    label: "Runtime",
  },
  "providers.binary-path": {
    label: "Binary path",
    description: "Name or absolute path on this host. Empty uses the installed CLI.",
  },
  "providers.shadow-home-path": {
    label: "Shadow home path",
    description: "Its own auth.json, with config, sessions, and skills from CODEX_HOME.",
  },
  "providers.idle-compaction": {
    label: "Idle compaction",
    description: "Ask to compact an old session when you return to it.",
  },
  "providers.auto-compact-after": {
    label: "Auto-compact after",
    description: "100,000 to 1,000,000 tokens. Empty uses Claude's default.",
  },
  "providers.background-compaction": {
    label: "Background compaction",
    description: "Write the summary before the context is full, so a turn does not wait to compact.",
  },
  "providers.auto-memory": {
    label: "Auto memory",
    description: "Claude's notes across sessions on this host. CLAUDE.md files always load.",
  },
  "providers.launch-arguments": {
    label: "Launch arguments",
    description: "One literal argument per row, passed without a shell.",
  },
  "providers.section-environment": {
    label: "Environment",
  },
  "providers.variables": {
    label: "Variables",
    description: "CLI settings, API keys, and base URLs. Saved secrets are never shown.",
  },
  "providers.section-models": {
    label: "Models",
    description: "Choose and order the models in the picker, or add a custom model ID.",
  },
  "providers.section-status-and-account": {
    label: "Status and account",
  },
  "providers.status": {
    label: "Status",
  },
  "providers.account": {
    label: "Account",
    description: "The CLI saves its login in this instance's home.",
  },
  "providers.saved-model-unavailable": {
    label: "Saved model not listed",
    description: "New sessions still request this model. If the provider rejects it, choose another model or reset the default.",
  },
  "providers.context-window": {
    label: "Context window",
    description: "Maximum context for this model in new sessions.",
  },
  "providers.model-instructions": {
    label: "Model instructions",
    description: "Added whenever this model runs, including existing sessions.",
  },
  "providers.reset-model-options": {
    label: "Reset model options",
    description: "Use this model's built-in reasoning, context window, and speed.",
  },
  "providers.section-advanced-provider-settings": {
    label: "Advanced provider settings",
  },
  "providers.status-check-interval": {
    label: "Status check interval",
    description: "Seconds between checks while a provider page is open. 0 turns them off.",
  },
  "providers.default-idle-compaction": {
    label: "Default idle compaction",
    description: "Ask to compact an old session when you return. Instances can override this.",
  },
  "providers.model-list": {
    label: "Model list",
  },
  "mcp.section-installed": {
    label: "Installed",
  },
  "mcp.section-connect-by-address": {
    label: "Connect by address",
  },
  "mcp.section-found": {
    label: "On your hosts",
  },
  "host.section-retention": {
    label: "Retention",
  },
  "host.delete-archived-automations-after": {
    label: "Delete archived automations after",
    description: "Days to keep archived automations and their runs. Conversations are kept.",
  },
  "host.delete-unfiled-recordings-after": {
    label: "Delete unfiled recordings after",
    description: "Days to keep browser recordings that are not filed or sent to an agent.",
  },
  "host.delete-session-copies-after": {
    label: "Delete unused session copies after",
    description: "Days without activity. Solus keeps a copy that it cannot make again.",
  },
} satisfies Record<string, SettingCopy>
