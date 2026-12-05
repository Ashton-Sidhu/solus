import { Callout, CALLOUT_KINDS, CALLOUT_LABELS, calloutKind, type CalloutKind } from "@solus/document-model/callout";

export function nextCalloutKind(kind: CalloutKind): CalloutKind {
  return CALLOUT_KINDS[(CALLOUT_KINDS.indexOf(kind) + 1) % CALLOUT_KINDS.length];
}

export const DocCallout = Callout.extend({
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;

      const dom = document.createElement("div");
      dom.className = "prose-callout";
      dom.setAttribute("role", "note");

      const label = document.createElement("button");
      label.type = "button";
      label.className = "prose-callout-label";
      label.contentEditable = "false";
      label.addEventListener("mousedown", (event) => event.preventDefault());
      label.addEventListener("click", () => {
        const pos = getPos();
        if (pos == null || !editor.isEditable) return;
        const kind = nextCalloutKind(calloutKind(current.attrs.kind));
        editor.chain().command(({ tr }) => {
          tr.setNodeMarkup(pos, undefined, { ...current.attrs, kind });
          return true;
        }).run();
      });

      const body = document.createElement("div");
      body.className = "prose-callout-body";
      dom.append(label, body);

      const paint = () => {
        const kind = calloutKind(current.attrs.kind);
        dom.dataset.kind = kind;
        label.textContent = CALLOUT_LABELS[kind];
        label.title = `${CALLOUT_LABELS[kind]}. Click for ${CALLOUT_LABELS[nextCalloutKind(kind)]}.`;
        label.disabled = !editor.isEditable;
      };
      paint();

      return {
        dom,
        contentDOM: body,
        ignoreMutation: (mutation) =>
          label.contains(mutation.target) || (mutation.type === "attributes" && mutation.target === dom),
        update: (updated) => {
          if (updated.type.name !== current.type.name) return false;
          current = updated;
          paint();
          return true;
        },
      };
    };
  },
});
