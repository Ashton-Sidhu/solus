export interface ThreadRowProviderInstance {
  readonly driverKind: string;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly showBadge: boolean;
}

const solusProviders = new Map<string, ThreadRowProviderInstance>([
  ["antigravity", { driverKind: "antigravity", displayName: "Google Antigravity", showBadge: false }],
  ["claude-code", { driverKind: "claudeAgent", displayName: "Claude Code", showBadge: false }],
  ["codex", { driverKind: "codex", displayName: "Codex", showBadge: false }],
  ["opencode", { driverKind: "opencode", displayName: "OpenCode", showBadge: false }],
  ["replay", { driverKind: "replay", displayName: "Replay", showBadge: false }],
]);

export function resolveSessionProviderInstance(
  _providers: undefined,
  provider: string,
): ThreadRowProviderInstance | null {
  return solusProviders.get(provider) ?? null;
}
