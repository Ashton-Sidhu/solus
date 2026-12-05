import { cutText } from "@solus/contracts/text-cut";
import { z } from "zod";
import { uuid } from "@solus/contracts/uuid";
import type {
  ReviewDraftComment,
  ReviewLensCodeAnchor,
  ReviewLensJob,
  ReviewLensSnapshot,
  ReviewLensSource,
  SavedLens,
} from "@solus/contracts/review";
import type { AgentMetadata } from "@solus/contracts/types";
import type { SettingsContext } from "../../../contexts";
import { parsePatchMetadata, patchFileChunks } from "../../../lib/pierre-diff";
import {
  clampReasoningEffort,
  defaultModelIdFor,
  defaultReasoningFor,
  modelOptionsFor,
  type PickerSelection,
} from "../../pickers/lib/picker-selection";
import { LENS_PROGRESS_STEPS } from "./review-progress";
import { isAbsoluteHostPath } from "@solus/contracts/host-path";

export interface LensPullRequestAdapter {
  canComment: boolean;
  commentReason?: string;
  patch: string | null;
  drafts: readonly ReviewDraftComment[];
  addDraft: (anchor: ReviewLensCodeAnchor, body: string) => string | null;
  removeDraft: (draftId: string) => void;
}

export type LensTabState = "absent" | "generating" | "unread" | "attention" | "ready";

export function isLensRunning(job: ReviewLensJob | null | undefined): boolean {
  return job?.status === "queued" || job?.status === "generating";
}

export function lensTabState(snapshot: ReviewLensSnapshot | null, unread: boolean): LensTabState {
  if (isLensRunning(snapshot?.job)) return "generating";
  if (snapshot?.job?.status === "failed") return "attention";
  if (unread) return "unread";
  return snapshot?.current ? "ready" : "absent";
}

export function lensJobLabel(job: ReviewLensJob): string {
  if (job.status === "queued") return job.kind === "edit" ? "Edit queued" : "Lens queued";
  const verb = job.kind === "edit" ? "Editing the lens" : "Making the lens";
  const step = LENS_PROGRESS_STEPS.find((s) => s.id === job.step);
  return step ? `${verb} · ${step.label}` : verb;
}

export function lensPickerSelection(
  settings: Pick<SettingsContext, "reviewAgent" | "reviewModel" | "reviewReasoning">,
  metadataByAgent: Record<string, AgentMetadata | null>,
): PickerSelection {
  const provider = settings.reviewAgent;
  const models = modelOptionsFor(provider, metadataByAgent);
  const modelId =
    settings.reviewModel && models.some((model) => model.id === settings.reviewModel)
      ? settings.reviewModel
      : defaultModelIdFor(provider, metadataByAgent);
  const reasoningEffort = settings.reviewReasoning
    ? clampReasoningEffort(provider, modelId, settings.reviewReasoning)
    : (defaultReasoningFor(provider, modelId) ?? "medium");
  return { provider, modelId, reasoningEffort, fastMode: false };
}

export function commentableNewLines(patch: string, path: string): Set<number> {
  const lines = new Set<number>();
  const chunk = patchFileChunks(patch).find((file) => file.path === path);
  const file = chunk ? parsePatchMetadata(chunk.text) : null;
  for (const hunk of file?.hunks ?? []) {
    for (let offset = 0; offset < hunk.additionCount; offset++) lines.add(hunk.additionStart + offset);
  }
  return lines;
}

export function draftLineRefusal(
  anchor: ReviewLensCodeAnchor | undefined,
  patch: string | null,
  drafts: readonly Pick<ReviewDraftComment, "path" | "line" | "side">[],
): string | null {
  if (!anchor) return "This part of the lens does not point at a line in the change.";
  if (patch === null) return "The diff is still loading.";
  if (!commentableNewLines(patch, anchor.path).has(anchor.line)) {
    return `${anchor.path}:${anchor.line} is not a line in this diff.`;
  }
  if (drafts.some((draft) => draft.path === anchor.path && draft.side === "new" && draft.line === anchor.line)) {
    return `There is already a draft on ${anchor.path}:${anchor.line}. Edit that draft in the diff.`;
  }
  return null;
}

export function framePointForPin(
  pin: { x: number; y: number },
  layer: { left: number; top: number; width: number; height: number },
  frame: { left: number; top: number },
) {
  return {
    x: layer.left + pin.x * layer.width - frame.left,
    y: layer.top + pin.y * layer.height - frame.top,
  };
}

export interface LensPinTarget {
  codeAnchor?: ReviewLensCodeAnchor;
  quote?: string;
}

export const anchorReplySchema = z.object({
  type: z.literal("solus-lens-anchor"),
  id: z.string(),
  path: z.string().nullable().optional().catch(undefined),
  line: z.number().int().positive().nullable().optional().catch(undefined),
  text: z.string().optional().catch(undefined),
});

export function parseAnchorReply(reply: Pick<z.output<typeof anchorReplySchema>, "path" | "line" | "text">): LensPinTarget {
  const target: LensPinTarget = {};
  const quote = reply.text?.trim().slice(0, 280);
  if (quote) target.quote = quote;
  const path = reply.path?.trim();
  if (path && reply.line && !isAbsoluteHostPath(path) && !path.includes("..")) {
    target.codeAnchor = { path, line: reply.line };
  }
  return target;
}

export function savedLensFromPrompt(prompt: string): SavedLens {
  const firstLine = prompt.trim().split("\n")[0] ?? "";
  const name = firstLine.length > 48 ? `${cutText(firstLine, 47).trimEnd()}…` : firstLine;
  return { id: uuid(), name: name || "Lens", prompt: prompt.trim() };
}

export const MAX_COMBINED_LENSES = 4;

export function combinedLensSource(lenses: readonly SavedLens[]): ReviewLensSource {
  const [first] = lenses;
  if (!first) throw new Error("Choose at least one saved lens.");
  if (lenses.length === 1) return { savedLensId: first.id, name: first.name, prompt: first.prompt };
  const names = lenses.map((lens) => lens.name.trim() || "Untitled lens");
  const sections = lenses.map((lens, index) => `## Tab ${index + 1}: ${names[index]}\n\n${lens.prompt.trim()}`);
  return {
    name: names.join(" + "),
    prompt: [
      `Make one lens with ${lenses.length} tabs, one for each section below, in this order.`,
      "Label each tab with its section name. Keep one short shared header above the tabs.",
      "Each tab follows its own section prompt. Show one tab at a time, and let the reader switch with a click or the arrow keys.",
      "",
      ...sections,
    ].join("\n\n"),
  };
}

export const LENS_TEMPLATES: Omit<SavedLens, "id">[] = [
  {
    name: "Architecture delta",
    prompt:
      "Draw the modules and data flow this change touches as a diagram. Mark what is new, what changed, and what was removed. Link each box to the file and line that shows it.",
  },
  {
    name: "Risk by file",
    prompt:
      "Show every changed file as a row, ranked by review risk. For each, give the reason in one sentence and the lines a reviewer must read first.",
  },
  {
    name: "Data flow",
    prompt:
      "Trace how one request or event moves through the changed code, step by step. Show where data is read, transformed, and written, and link each step to its line.",
  },
];

const ANCHOR_REPLY_TIMEOUT_MS = 600;

export function queryLensAnchor(
  frame: HTMLIFrameElement,
  point: { x: number; y: number },
): Promise<LensPinTarget> {
  const target = frame.contentWindow;
  if (!target) return Promise.resolve({});
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish({}), ANCHOR_REPLY_TIMEOUT_MS);
    function finish(result: LensPinTarget) {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(result);
    }
    function onMessage(event: MessageEvent) {
      if (event.source !== target) return;
      const reply = anchorReplySchema.safeParse(event.data);
      if (!reply.success || reply.data.id !== id) return;
      finish(parseAnchorReply(reply.data));
    }
    window.addEventListener("message", onMessage);
    target.postMessage({ type: "solus-lens-anchor-query", id, x: point.x, y: point.y }, "*");
  });
}
