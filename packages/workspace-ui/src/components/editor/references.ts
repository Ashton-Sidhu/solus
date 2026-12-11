
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { PlanRefAttrs } from "./planRefExtension";
import type { PrRefAttrs } from "./prRefExtension";
import type { WorkRefAttrs } from "./workRefExtension";
import type { FileRefAttrs } from "./fileRefExtension";
import type { SlashRefAttrs } from "./slashRefExtension";
import type { SessionRefAttrs } from "./sessionRefExtension";
import type { PersonRefAttrs } from "./personRefExtension";
import {
  fileReferenceText,
  serializeReferenceToken,
  type ReferenceToken,
} from "./reference-tokens";
import type {
  PlanReference,
  WorkReference,
  SessionReference,
} from "@solus/contracts/types";

type ProseMirrorNode = Editor["state"]["doc"];
type ResolvedPos = Editor["state"]["selection"]["$head"];
type ReferenceAttrs = PlanRefAttrs | PrRefAttrs | WorkRefAttrs | FileRefAttrs | SlashRefAttrs | SessionRefAttrs | PersonRefAttrs;

export function textBeforeCursor(editor: Editor | null): string {
  if (!editor) return "";
  const sel = editor.state.selection;
  return editor.state.doc.textBetween(sel.$head.start(), sel.from);
}

export function isCaretAtStart(editor: Editor | null): boolean {
  if (!editor) return false;
  return editor.state.selection.from === 1;
}

export function isCaretAtLineEnd(editor: Editor | null): boolean {
  if (!editor) return true;
  const selection = editor.state.selection;
  return selection.from === selection.$head.end();
}


function findTriggerDocPos(
  head: ResolvedPos,
  selFrom: number,
  textIdx: number,
): number {
  let textSeen = 0;
  let found = false;
  let docPos = selFrom;

  head.parent.forEach((child: ProseMirrorNode, offset: number) => {
    if (found) return;
    const childDocPos = head.start() + offset;
    if (childDocPos >= selFrom) return;
    if (child.isText) {
      const len = Math.min(child.text?.length ?? 0, selFrom - childDocPos);
      if (textSeen + len > textIdx) {
        docPos = childDocPos + (textIdx - textSeen);
        found = true;
      } else {
        textSeen += len;
      }
    }
  });

  return docPos;
}

function insertReferenceNode(
  editor: Editor | null,
  nodeName: string,
  attrs: ReferenceAttrs,
  triggerPattern: RegExp,
): boolean {
  if (!editor) return false;
  const sel = editor.state.selection;
  const head = sel.$head;
  const textBefore = editor.state.doc.textBetween(head.start(), sel.from);
  const match = textBefore.match(triggerPattern);

  const { tr, schema } = editor.state;
  const nodeType = schema.nodes[nodeName];
  if (!nodeType) return false;

  const node = nodeType.create(attrs);

  if (match && match.index !== undefined) {
    const matchStart = match[0].length - match[0].trimStart().length;
    const deleteFrom = findTriggerDocPos(
      head,
      sel.from,
      match.index + matchStart,
    );
    tr.delete(deleteFrom, sel.from);
    tr.insert(deleteFrom, node);
    tr.insertText(" ");
  } else {
    tr.insert(sel.from, node);
    tr.insertText(" ");
  }

  editor.view.dispatch(tr);
  return true;
}

export function updateTriggerText(
  editor: Editor | null,
  triggerPattern: RegExp,
  replacement: string,
): boolean {
  if (!editor) return false;
  const sel = editor.state.selection;
  const head = sel.$head;
  const textBefore = editor.state.doc.textBetween(head.start(), sel.from);
  const match = textBefore.match(triggerPattern);
  if (!match || match.index === undefined) return false;

  const matchStart = match[0].length - match[0].trimStart().length;
  const deleteFrom = findTriggerDocPos(head, sel.from, match.index + matchStart);
  const { tr } = editor.state;
  tr.delete(deleteFrom, sel.from);
  tr.insertText(replacement, deleteFrom);
  editor.view.dispatch(tr);
  return true;
}

export function unwrapFileReference(editor: Editor | null, pos: number): boolean {
  if (!editor) return false;
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== "fileReference") return false;

  const text = fileReferenceText(String(node.attrs.path ?? "").replace(/\/+$/, ""));
  const { tr, schema } = editor.state;
  tr.replaceWith(pos, pos + node.nodeSize, schema.text(text));
  tr.setSelection(TextSelection.create(tr.doc, pos + text.length));
  editor.view.dispatch(tr);
  return true;
}

export function insertPlanReference(
  editor: Editor | null,
  attrs: PlanRefAttrs,
  triggerPattern: RegExp,
): boolean {
  return insertReferenceNode(
    editor,
    "planReference",
    attrs,
    triggerPattern,
  );
}

export function insertWorkReference(
  editor: Editor | null,
  attrs: WorkRefAttrs,
  triggerPattern: RegExp,
): boolean {
  return insertReferenceNode(
    editor,
    "workReference",
    attrs,
    triggerPattern,
  );
}

export function insertPrReference(
  editor: Editor | null,
  attrs: PrRefAttrs,
  triggerPattern: RegExp,
): boolean {
  return insertReferenceNode(
    editor,
    "prReference",
    attrs,
    triggerPattern,
  );
}

export function insertFileReference(
  editor: Editor | null,
  attrs: FileRefAttrs,
  triggerPattern: RegExp,
): boolean {
  return insertReferenceNode(
    editor,
    "fileReference",
    attrs,
    triggerPattern,
  );
}

export function insertSlashReference(
  editor: Editor | null,
  attrs: SlashRefAttrs,
  triggerPattern: RegExp,
): boolean {
  return insertReferenceNode(
    editor,
    "slashReference",
    attrs,
    triggerPattern,
  );
}

export function insertSessionReference(
  editor: Editor | null,
  attrs: SessionRefAttrs,
  triggerPattern: RegExp,
): boolean {
  return insertReferenceNode(
    editor,
    "sessionReference",
    attrs,
    triggerPattern,
  );
}

export function insertReference(
  editor: Editor | null,
  token: ReferenceToken,
  triggerPattern: RegExp,
): boolean {
  switch (token.kind) {
    case "file": {
      const { kind: _, ...attrs } = token;
      return insertFileReference(editor, attrs, triggerPattern);
    }
    case "plan": {
      const { kind: _, ...attrs } = token;
      return insertPlanReference(editor, attrs, triggerPattern);
    }
    case "work": {
      const { kind: _, ...attrs } = token;
      return insertWorkReference(editor, attrs, triggerPattern);
    }
    case "pr": {
      const { number, title, repo, cwd } = token;
      return insertPrReference(editor, { number, title, repo: repo ?? null, cwd: cwd ?? null }, triggerPattern);
    }
    case "slash": {
      const { kind: _, ...attrs } = token;
      return insertSlashReference(editor, attrs, triggerPattern);
    }
    case "session": {
      const { kind: _, ...attrs } = token;
      return insertSessionReference(editor, attrs, triggerPattern);
    }
    case "person": {
      const { kind: _, ...attrs } = token;
      return insertReferenceNode(editor, "personReference", attrs, triggerPattern);
    }
    case "login":
      return updateTriggerText(editor, triggerPattern, `@${token.login} `);
    case "task":
    case "automation":
    case "host":
      return updateTriggerText(
        editor,
        triggerPattern,
        `${serializeReferenceToken(token)} `,
      );
  }
}


export interface ExtractedReferences {
  planRefs: PlanReference[];
  workRefs: WorkReference[];
  sessionRefs: SessionReference[];
}

export function extractRefs(editor: Editor | null): ExtractedReferences {
  const planRefs: PlanReference[] = [];
  const workRefs: WorkReference[] = [];
  const sessionRefs: SessionReference[] = [];
  if (!editor) return { planRefs, workRefs, sessionRefs };
  const seenPlans = new Set<string>();
  const seenWorks = new Set<string>();
  const seenSessions = new Set<string>();
  editor.state.doc.descendants((node) => {
    const name = node.type.name;
    if (
      name === "planReference" &&
      node.attrs.planId &&
      !seenPlans.has(node.attrs.planId)
    ) {
      seenPlans.add(node.attrs.planId);
      planRefs.push({
        planId: node.attrs.planId,
        sessionId: node.attrs.sessionId,
        planToolUseId: node.attrs.planToolUseId,
        title: node.attrs.title,
        status: node.attrs.status,
      });
    } else if (
      name === "workReference" &&
      node.attrs.workId &&
      !seenWorks.has(node.attrs.workId)
    ) {
      seenWorks.add(node.attrs.workId);
      workRefs.push({
        workId: node.attrs.workId,
        title: node.attrs.title,
        type: node.attrs.type,
      });
    } else if (
      name === "sessionReference" &&
      node.attrs.sessionId &&
      !seenSessions.has(node.attrs.sessionId)
    ) {
      seenSessions.add(node.attrs.sessionId);
      sessionRefs.push({
        sessionId: node.attrs.sessionId,
        provider: node.attrs.provider,
        title: node.attrs.title,
        cwd: node.attrs.cwd,
      });
    }
  });
  return { planRefs, workRefs, sessionRefs };
}
