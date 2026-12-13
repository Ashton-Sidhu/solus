import type { ThreadListV2Status } from "./threadListV2";
import { type DotMarkName } from "@solus/client-core/dot-marks";
import { msg } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";


export interface StateGlyph {
  readonly label: string;
  readonly glyphOnly?: true;
  readonly icon: AppSymbolName;
  readonly className: string;
  readonly iconTintClassName: string;
}

export const STATE_GLYPHS = {
  approval: {
    label: msg("Approval", { $context: "thread status, waiting for approval" }),
    icon: "exclamationmark.shield",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  input: {
    label: msg("Input", { $context: "thread status, waiting for user input" }),
    icon: "questionmark.bubble",
    className: "text-adaptive-indigo-600-300",
    iconTintClassName: "accent-adaptive-indigo-600-300",
  },
  limited: {
    label: msg("Limited", { $context: "thread status, usage limit reached" }),
    icon: "clock",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  failed: {
    label: msg("Failed", { $context: "thread status" }),
    glyphOnly: true,
    icon: "xmark.circle",
    className: "text-danger-foreground",
    iconTintClassName: "accent-danger-foreground",
  },
  done: {
    label: msg("Done", { $context: "thread status, turn finished" }),
    glyphOnly: true,
    icon: "checkmark.circle",
    className: "text-adaptive-emerald-700-300",
    iconTintClassName: "accent-adaptive-emerald-700-300",
  },
} as const satisfies Record<string, StateGlyph>;

export type StateGlyphName = keyof typeof STATE_GLYPHS;

export const DOT_MARK_LABEL = {
  starting: msg("Starting", { $context: "thread status, the agent starts" }),
  thinking: msg("Thinking", { $context: "thread status" }),
  reading: msg("Reading files", { $context: "thread status" }),
  editing: msg("Editing files", { $context: "thread status" }),
  running: msg("Running a command", { $context: "thread status" }),
  searching: msg("Searching", { $context: "thread status" }),
  writing: msg("Writing a reply", { $context: "thread status" }),
  working: msg("Working", { $context: "thread status" }),
  background: msg("Background work running", { $context: "thread status" }),
  offline: msg("Host offline", { $context: "thread status, the host cannot be reached" }),
  delegating: msg("Waiting on its agents", {
    $context: "thread status, the agent waits on the agents it started",
  }),
} satisfies Record<DotMarkName, string>;

export type StateMark =
  | { readonly kind: "dot"; readonly mark: DotMarkName; readonly startedAt: number | null }
  | { readonly kind: "glyph"; readonly glyph: StateGlyphName };









export const STATUS_LABEL_BY_STATUS = {
  approval: STATE_GLYPHS.approval,
  input: STATE_GLYPHS.input,
  request: {
    label: msg("Request", { $context: "thread status, a guest request is waiting" }),
    icon: "person.crop.circle",
    className: "text-adaptive-fuchsia-600-300",
    iconTintClassName: "accent-adaptive-fuchsia-600-300",
  },
  failed: STATE_GLYPHS.failed,
  limited: STATE_GLYPHS.limited,
  working: undefined,
  waiting: undefined,
  ready: undefined,
} satisfies Record<ThreadListV2Status, StateGlyph | undefined>;
