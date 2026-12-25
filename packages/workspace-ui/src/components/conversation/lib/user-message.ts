import type { PromptSender } from "@solus/contracts/types";

const COLLAPSED_CHARACTER_LIMIT = 700;
const COLLAPSED_LINE_LIMIT = 12;

export function shouldCollapseUserMessage(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed) return false;

  return (
    trimmed.length > COLLAPSED_CHARACTER_LIMIT ||
    trimmed.split(/\r?\n/).length > COLLAPSED_LINE_LIMIT
  );
}

export function promptSummary(text: string): string {
  return text.trim().split(/\r?\n/, 1)[0] ?? "";
}

const SENDER_FALLBACK = { agent: "Agent", automation: "Automation", service: "Service" } as const satisfies Record<PromptSender["kind"], string>;

export function promptSenderLabel(sender: PromptSender, currentName?: string): string {
  const sentName = sender.kind === "agent" ? sender.title : sender.name;
  return currentName?.trim() || sentName?.trim() || SENDER_FALLBACK[sender.kind];
}
