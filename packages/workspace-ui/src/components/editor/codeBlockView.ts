import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { mount, unmount } from "svelte";
import CodeBlockLanguageSelect from "./CodeBlockLanguageSelect.svelte";
import { codeBlockPickerLanguage } from "./lib/code-block-language";
import { setCodeBlockLanguage } from "./lib/code-block-language-command";
import { fenceLanguage } from "@solus/document-model/fences";
import { z } from "zod";

const codeBlockLanguageSchema = z.string().nullable().catch(null);

const LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "plain" },
  { value: "bash", label: "bash" },
  { value: "c", label: "c" },
  { value: "cpp", label: "c++" },
  { value: "css", label: "css" },
  { value: "go", label: "go" },
  { value: "java", label: "java" },
  { value: "javascript", label: "js" },
  { value: "json", label: "json" },
  { value: "markdown", label: "md" },
  { value: "mermaid", label: "mermaid" },
  { value: "python", label: "py" },
  { value: "rust", label: "rust" },
  { value: "shell", label: "shell" },
  { value: "sql", label: "sql" },
  { value: "typescript", label: "ts" },
  { value: "xml", label: "html" },
  { value: "yaml", label: "yaml" },
];

function renderableBlockFor(language: string | null): "html" | "mermaid" | null {
  const fence = fenceLanguage(language ?? "");
  if (fence === "html") return "html";
  if (fence === "mermaid") return "mermaid";
  return null;
}

function control(label: string, title: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "doc-code-block__btn";
  button.textContent = label;
  button.title = title;
  button.addEventListener("mousedown", (e) => e.preventDefault());
  return button;
}

export const DocCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const currentNode = { value: node };

      const dom = document.createElement("div");
      dom.className = "doc-code-block solus-code-block";

      const caption = document.createElement("div");
      caption.className = "solus-code-head";
      caption.contentEditable = "false";

      const controls = document.createElement("div");
      controls.className = "doc-code-block__controls";

      const languageTarget = document.createElement("div");
      languageTarget.className = "solus-code-lang";
      const languagePicker = mount(CodeBlockLanguageSelect, {
        target: languageTarget,
        props: {
          initialValue: codeBlockPickerLanguage(
            codeBlockLanguageSchema.parse(currentNode.value.attrs.language),
          ),
          options: LANGUAGES,
          onValueChange: (value: string) => {
            const pos = getPos();
            if (pos == null) return;
            editor
              .chain()
              .command(({ tr }) => setCodeBlockLanguage(tr, pos, value))
              .run();
            requestAnimationFrame(() => editor.commands.focus());
          },
        },
      });

      const wrap = control("wrap", "Wrap long lines");
      wrap.addEventListener("click", () => {
        const on = dom.classList.toggle("doc-code-block--wrap");
        wrap.classList.toggle("doc-code-block__btn--on", on);
      });

      const render = control("render", "Render this block");
      render.addEventListener("click", () => {
        const pos = getPos();
        if (pos == null) return;
        const text = currentNode.value.textContent;
        editor
          .chain()
          .focus()
          .command(({ tr, state }) => {
            const block = renderableBlockFor(codeBlockLanguageSchema.parse(currentNode.value.attrs.language)) === "mermaid"
              ? state.schema.nodes.mermaidBlock?.create({ source: text })
              : state.schema.nodes.htmlBlock?.create({ html: text, explicit: true });
            if (!block) return false;
            tr.replaceWith(pos, pos + currentNode.value.nodeSize, block);
            return true;
          })
          .run();
      });

      const copy = control("copy", "Copy code");
      copy.addEventListener("click", () => {
        void navigator.clipboard
          .writeText(currentNode.value.textContent)
          .then(() => {
            copy.textContent = "copied";
            setTimeout(() => (copy.textContent = "copy"), 1400);
          })
          .catch(() => {});
      });

      const syncRender = () => {
        const kind = renderableBlockFor(codeBlockLanguageSchema.parse(currentNode.value.attrs.language));
        const show =
          (kind === "html" && !!editor.state.schema.nodes.htmlBlock) ||
          (kind === "mermaid" && !!editor.state.schema.nodes.mermaidBlock);
        render.style.display = show ? "" : "none";
        render.title = kind === "mermaid" ? "Draw this diagram" : "Render this HTML";
      };
      syncRender();

      controls.append(render, wrap, copy);
      caption.append(languageTarget, controls);

      const pre = document.createElement("pre");
      const code = document.createElement("code");
      pre.appendChild(code);
      dom.append(caption, pre);

      const syncFocus = () => {
        const pos = getPos();
        if (pos == null) return;
        const { from, to } = editor.state.selection;
        const end = pos + currentNode.value.nodeSize;
        dom.classList.toggle("doc-code-block--focused", from >= pos && to <= end);
      };
      editor.on("selectionUpdate", syncFocus);
      syncFocus();

      return {
        dom,
        contentDOM: code,
        ignoreMutation: (mutation) =>
          caption.contains(mutation.target) ||
          (mutation.type === "attributes" && mutation.target === dom),
        update: (updated) => {
          if (updated.type.name !== currentNode.value.type.name) return false;
          currentNode.value = updated;
          const next = codeBlockPickerLanguage(
            codeBlockLanguageSchema.parse(updated.attrs.language),
          );
          languagePicker.setLanguage(next);
          syncRender();
          syncFocus();
          return true;
        },
        destroy: () => {
          editor.off("selectionUpdate", syncFocus);
          void unmount(languagePicker);
        },
      };
    };
  },
});
