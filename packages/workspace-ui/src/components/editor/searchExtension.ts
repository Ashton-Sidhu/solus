import { literalFindPattern } from "../artifact/lib/file-find";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchState {
  searchTerm: string;
  replaceTerm: string;
  caseSensitive: boolean;
  results: SearchMatch[];
  currentIndex: number;
  deco: DecorationSet;
}

export const searchPluginKey = new PluginKey<SearchState>("documentSearch");

export function getSearchState(state: EditorState): SearchState | undefined {
  return searchPluginKey.getState(state);
}

function findMatches(
  doc: ProseMirrorNode,
  term: string,
  caseSensitive: boolean,
): SearchMatch[] {
  const results: SearchMatch[] = [];
  if (!term) return results;
  const pattern = literalFindPattern(term, caseSensitive);
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    let run = "";
    let start = pos + 1;
    function flush() {
      for (const match of run.matchAll(pattern)) {
        results.push({ from: start + match.index, to: start + match.index + match[0].length });
      }
      run = "";
    }
    node.forEach((child, offset) => {
      if (child.isText) {
        if (!run) start = pos + 1 + offset;
        run += child.text;
      } else flush();
    });
    flush();
    return false;
  });
  return results;
}

function buildDeco(
  doc: ProseMirrorNode,
  results: SearchMatch[],
  currentIndex: number,
): DecorationSet {
  if (results.length === 0) return DecorationSet.empty;
  const visible = results.length > 2000 ? [results[currentIndex]!] : results;
  const decos = visible.map((r) =>
    Decoration.inline(r.from, r.to, {
      class:
        r === results[currentIndex]
          ? "search-match search-match--current"
          : "search-match",
    }),
  );
  return DecorationSet.create(doc, decos);
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    documentSearch: {
      setSearchTerm: (term: string) => ReturnType;
      setReplaceTerm: (term: string) => ReturnType;
      setSearchCaseSensitive: (value: boolean) => ReturnType;
      findNextMatch: () => ReturnType;
      findPrevMatch: () => ReturnType;
      replaceCurrentMatch: () => ReturnType;
      replaceAllMatches: () => ReturnType;
      clearSearch: () => ReturnType;
    };
  }
}

const EMPTY: SearchState = {
  searchTerm: "",
  replaceTerm: "",
  caseSensitive: false,
  results: [],
  currentIndex: 0,
  deco: DecorationSet.empty,
};

export const SearchExtension = Extension.create({
  name: "documentSearch",

  addCommands() {
    const setMeta = (patch: Partial<SearchState>) =>
      ({ tr, dispatch }: { tr: import("@tiptap/pm/state").Transaction; dispatch?: (tr: import("@tiptap/pm/state").Transaction) => void }) => {
        if (dispatch) dispatch(tr.setMeta(searchPluginKey, patch));
        return true;
      };

    return {
      setSearchTerm:
        (term) =>
        ({ tr, dispatch }) => {
          if (dispatch)
            dispatch(
              tr.setMeta(searchPluginKey, { searchTerm: term, currentIndex: 0 }),
            );
          return true;
        },
      setReplaceTerm: (term) => setMeta({ replaceTerm: term }),
      setSearchCaseSensitive:
        (value) =>
        ({ tr, dispatch }) => {
          if (dispatch)
            dispatch(
              tr.setMeta(searchPluginKey, {
                caseSensitive: value,
                currentIndex: 0,
              }),
            );
          return true;
        },
      findNextMatch:
        () =>
        ({ state, tr, dispatch }) => {
          const s = searchPluginKey.getState(state);
          if (!s || s.results.length === 0) return false;
          const idx = (s.currentIndex + 1) % s.results.length;
          if (dispatch) {
            const match = s.results[idx];
            tr.setMeta(searchPluginKey, { currentIndex: idx });
            tr.setSelection(TextSelection.create(tr.doc, match.from, match.to));
            tr.scrollIntoView();
            dispatch(tr);
          }
          return true;
        },
      findPrevMatch:
        () =>
        ({ state, tr, dispatch }) => {
          const s = searchPluginKey.getState(state);
          if (!s || s.results.length === 0) return false;
          const idx =
            (s.currentIndex - 1 + s.results.length) % s.results.length;
          if (dispatch) {
            const match = s.results[idx];
            tr.setMeta(searchPluginKey, { currentIndex: idx });
            tr.setSelection(TextSelection.create(tr.doc, match.from, match.to));
            tr.scrollIntoView();
            dispatch(tr);
          }
          return true;
        },
      replaceCurrentMatch:
        () =>
        ({ state, tr, dispatch }) => {
          const s = searchPluginKey.getState(state);
          if (!s || s.results.length === 0) return false;
          const match = s.results[s.currentIndex];
          if (dispatch) {
            tr.insertText(s.replaceTerm, match.from, match.to);
            tr.scrollIntoView();
            dispatch(tr);
          }
          return true;
        },
      replaceAllMatches:
        () =>
        ({ state, tr, dispatch }) => {
          const s = searchPluginKey.getState(state);
          if (!s || s.results.length === 0) return false;
          if (dispatch) {
            for (let i = s.results.length - 1; i >= 0; i--) {
              const m = s.results[i];
              tr.insertText(s.replaceTerm, m.from, m.to);
            }
            dispatch(tr);
          }
          return true;
        },
      clearSearch:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch)
            dispatch(
              tr.setMeta(searchPluginKey, { searchTerm: "", currentIndex: 0 }),
            );
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchPluginKey,
        state: {
          init: () => EMPTY,
          apply(tr, value, _oldState, newState) {
            const meta = tr.getMeta(searchPluginKey) as
              | Partial<SearchState>
              | undefined;

            if (!meta && (!tr.docChanged || !value.searchTerm)) return value;

            let searchTerm = value.searchTerm;
            let replaceTerm = value.replaceTerm;
            let caseSensitive = value.caseSensitive;
            let results = value.results;
            let currentIndex = value.currentIndex;

            if (meta) {
              if (meta.searchTerm !== undefined) searchTerm = meta.searchTerm;
              if (meta.replaceTerm !== undefined) replaceTerm = meta.replaceTerm;
              if (meta.caseSensitive !== undefined)
                caseSensitive = meta.caseSensitive;
              if (meta.currentIndex !== undefined)
                currentIndex = meta.currentIndex;
            }

            const paramsChanged =
              meta &&
              (meta.searchTerm !== undefined ||
                meta.caseSensitive !== undefined);

            if (paramsChanged || (tr.docChanged && searchTerm)) {
              // @ts-expect-error Bun resolved duplicate ProseMirror package identities.
              results = findMatches(newState.doc, searchTerm, caseSensitive);
              if (currentIndex >= results.length)
                currentIndex = results.length > 0 ? results.length - 1 : 0;
            }

            const deco =
              searchTerm && results.length
                // @ts-expect-error Bun resolved duplicate ProseMirror package identities.
                ? buildDeco(newState.doc, results, currentIndex)
                : DecorationSet.empty;

            return {
              searchTerm,
              replaceTerm,
              caseSensitive,
              results,
              currentIndex,
              deco,
            };
          },
        },
        props: {
          // @ts-expect-error Bun resolved duplicate ProseMirror package identities.
          decorations(state) {
            return searchPluginKey.getState(state)?.deco;
          },
        },
      }),
    ];
  },
});
