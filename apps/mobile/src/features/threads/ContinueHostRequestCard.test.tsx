import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

// WHY: docs/plans/continue-on-another-host.md decision 3. An agent may only ask:
// moving the code to another machine needs the person's press. The card answers
// the question with the host the person chose (the agent's by default), or a
// decline, and an answered card stays as one line.

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <i data-symbol={name} />,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) =>
    <button disabled={disabled} onClick={onPress}>{label}</button>,
}));
vi.mock("../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: ({ label, onPress, disabled, selected }: { label: string; onPress: () => void; disabled?: boolean; selected: boolean }) =>
    <button aria-pressed={selected} disabled={disabled} onClick={onPress}>{label}</button>,
}));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
}));

import { ContinueHostRequestCard } from "./ContinueHostRequestCard";

const question: PendingQuestion = {
  kind: "continue-host",
  questionId: "move",
  questions: [],
  continueHost: {
    chosenHostId: "win",
    reason: "The tests need Windows.",
    targets: [
      { hostId: "mac", label: "Mac", os: "macos", reason: null },
      { hostId: "win", label: "Windows box", os: "windows", reason: null },
      { hostId: "lab", label: "Lab", os: "linux", reason: "Offline" },
    ],
  },
};

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

function render(props: Partial<Parameters<typeof ContinueHostRequestCard>[0]> = {}) {
  const onAnswer = vi.fn();
  const container = document.createElement("div");
  root = createRoot(container);
  act(() => root!.render(
    <ContinueHostRequestCard question={question} answers={undefined} responding={false} mayDrive hasUnsentPrompts={false} onAnswer={onAnswer} {...props} />,
  ));
  const button = (label: string) => [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === label)!;
  return { container, onAnswer, button };
}

const unnamed: PendingQuestion = { ...question, continueHost: { ...question.continueHost!, chosenHostId: undefined } };

it("names the host the agent matched in its title, with the reason, and no list to pick from", () => {
  const { container, onAnswer, button } = render();
  expect(container.textContent).toContain("Continue on Windows box?");
  expect(container.textContent).toContain("The tests need Windows.");
  expect(container.querySelector("section")).toBeNull();
  act(() => button("Continue").click());
  expect(onAnswer).toHaveBeenCalledWith({ status: "chosen", hostId: "win" });
});

it("with no single match, asks about another host and lists the hosts, a host that cannot take the session disabled", () => {
  const { container, onAnswer, button } = render({ question: unnamed });
  expect(container.textContent).toContain("Continue on another host?");
  expect(button("Lab").disabled).toBe(true);
  expect(button("Continue").disabled).toBe(true);
  act(() => button("Mac").click());
  act(() => button("Continue").click());
  act(() => button("Not now").click());
  expect(onAnswer.mock.calls).toEqual([[{ status: "chosen", hostId: "mac" }], [{ status: "declined" }]]);
});

it("lets only a person who may prompt answer, and holds Continue while a message waits on this phone, with no other text", () => {
  const readOnly = render({ mayDrive: false });
  expect(readOnly.button("Continue").disabled).toBe(true);
  expect(readOnly.button("Not now").disabled).toBe(true);
  expect(readOnly.container.textContent).toBe("Continue on Windows box?The tests need Windows.ContinueNot now");
  act(() => root?.unmount());
  const waiting = render({ hasUnsentPrompts: true });
  expect(waiting.container.textContent).toBe("Continue on Windows box?The tests need Windows.ContinueNot now");
  expect(waiting.button("Continue").disabled).toBe(true);
  expect(waiting.button("Not now").disabled).toBe(false);
});

it("collapses to one line once the host records the answer", () => {
  const chosen = render({ answers: { status: "chosen", hostId: "win" } });
  expect(chosen.container.textContent).toBe("Continued on Windows box");
  expect(chosen.container.querySelector("button")).toBeNull();
  act(() => root?.unmount());
  const declined = render({ answers: { status: "declined" } });
  expect(declined.container.textContent).toBe("Stayed here");
});
