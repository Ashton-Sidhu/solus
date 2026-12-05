import type { Component } from "svelte";

export type SessionAction = {
  id: string;
  label: string;
  icon: Component<{ size?: number }>;
  shortcut: string;
  count?: number;
  disabledReason?: string;
  run: () => void;
};

export function filterSessionActions(
  actions: readonly SessionAction[],
  query: string,
): SessionAction[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...actions];
  const matches = actions.filter((action) => {
    const label = action.label.toLowerCase();
    return words.every((word) => label.includes(word));
  });
  const startsWithFirstWord = (action: SessionAction) =>
    action.label.toLowerCase().startsWith(words[0]);
  return [
    ...matches.filter(startsWithFirstWord),
    ...matches.filter((action) => !startsWithFirstWord(action)),
  ];
}


export function continueOnHostAnchor(row: HTMLElement | null): HTMLElement | null {
  return row?.querySelector<HTMLElement>('[data-session-action="continue-on-host"]') ?? row
}
