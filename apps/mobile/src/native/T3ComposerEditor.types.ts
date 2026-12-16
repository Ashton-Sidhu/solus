import type { SelectableMarkdownModel } from "./SelectableMarkdownText.types";
import type { ComposerContext } from "@solus-mobile/features/composer/composer-context";
import type { Ref } from "react";
import type { StyleProp, TextStyle, ViewStyle } from "react-native";

import type { ComposerEnterBehavior } from "../lib/composerEnterBehavior";

export type { ComposerEnterBehavior };

export interface ComposerSkill {
  readonly name: string;
  readonly displayName?: string;
  readonly shortDescription?: string;
  readonly description?: string;
  readonly enabled: boolean;
  readonly userInvocable?: boolean;
  readonly path?: string;
}

export type ComposerEditorSelection = {
  readonly start: number;
  readonly end: number;
};

export type ComposerTextPaste = {
  readonly value: string;
  readonly eventCount: number;
  readonly text: string;
  readonly selection: ComposerEditorSelection;
};

export interface ComposerEditorHandle {
  focus: () => void;
  blur: () => void;
  setSelection: (selection: ComposerEditorSelection) => void;
  flushPendingInput: () => Promise<void>;
}

export interface ComposerEditorProps {
  readonly ref?: Ref<ComposerEditorHandle>;
  readonly value: string;
  readonly context?: ComposerContext;
  readonly clipboardFragment?: string;
  readonly onPasteContext?: (
    clipboard: ComposerTextPaste & {
      readonly fragment: string;
      readonly html: string;
      readonly kind?: "richPaste" | "richDrop";
    },
  ) => void;
  readonly skills?: ReadonlyArray<ComposerSkill>;
  readonly models?: ReadonlyArray<SelectableMarkdownModel>;
  readonly selection?: ComposerEditorSelection;
  readonly placeholder?: string;
  readonly autoFocus?: boolean;
  readonly editable?: boolean;
  readonly readOnly?: boolean;
  readonly scrollEnabled?: boolean;
  readonly autoCorrect?: boolean;
  readonly spellCheck?: boolean;
  readonly multiline?: boolean;
  readonly contentInsetVertical?: number;
  readonly singleLineCentered?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly textStyle?: StyleProp<TextStyle>;
  readonly onChangeText: (value: string) => void;
  readonly readResetGeneration?: () => number;
  readonly onSelectionChange?: (selection: ComposerEditorSelection) => void;
  readonly onPasteImages?: (uris: ReadonlyArray<string>, reservedCount?: number) => void;
  readonly onPasteImagesPending?: (delta: number) => void;
  readonly onContextPress?: (reference: {
    readonly source: string;
    readonly start: number;
    readonly end: number;
  }) => void;
  readonly onPasteText?: (paste: ComposerTextPaste) => void;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  readonly onContentSizeChange?: (size: {
    readonly width: number;
    readonly height: number;
  }) => void;
  readonly enterBehavior?: ComposerEnterBehavior;
  readonly submitTitle?: string;
  readonly alternateSubmitTitle?: string;
  readonly editMode?: "" | "history" | "list";
  readonly onEffortStep?: (step: -1 | 1) => void;
  readonly onEditCommand?: (command: "undo" | "redo" | "indent" | "outdent") => void;
  readonly onSubmit?: (alternate: boolean) => void;
}
