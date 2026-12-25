const SESSION_PROVIDER_ICONS = new Map([
  ["antigravity", "antigravity"],
  ["claude-code", "claudeAgent"],
  ["codex", "codex"],
  ["opencode", "opencode"],
  ["replay", "replay"],
]);

export function sessionProviderIcon(provider: string): string | null {
  return SESSION_PROVIDER_ICONS.get(provider) ?? null;
}
