import { decodeMsg, decodeOptions, mFallback } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import * as Schema from "effect/Schema";

export type MarkedText = ReadonlyArray<string>;
export const MarkedText = Schema.Array(Schema.String);

function englishSentence(marked: string): string {
  return typeof decodeOptions(marked)?.$_source === "string" ? decodeMsg(marked) : marked;
}

export function markedTextEnglish(text: MarkedText): string {
  return text.map(englishSentence).join(" ");
}

export function resolveMarkedText(text: MarkedText, resolve: MFunctionType = mFallback): string {
  return text.map((sentence) => resolve(sentence)).join(" ");
}

export function translatableDetail(...text: MarkedText): {
  readonly detail: string;
  readonly i18nMessage: MarkedText;
} {
  return { detail: markedTextEnglish(text), i18nMessage: text };
}

export function translatableMessage(...text: MarkedText): {
  readonly message: string;
  readonly i18nMessage: MarkedText;
} {
  return { message: markedTextEnglish(text), i18nMessage: text };
}

export function errorI18nMessage(error: unknown): MarkedText | undefined {
  if (typeof error !== "object" || error === null || !("i18nMessage" in error)) return undefined;
  const text = error.i18nMessage;
  return Array.isArray(text) && text.every((sentence) => typeof sentence === "string")
    ? text
    : undefined;
}

export function errorDisplayMessage(
  error: unknown,
  resolve: MFunctionType = mFallback,
): string | null {
  const text = errorI18nMessage(error);
  if (text !== undefined) return resolveMarkedText(text, resolve);
  if (typeof error !== "object" || error === null || !("message" in error)) return null;
  return typeof error.message === "string" && error.message.trim().length > 0
    ? error.message
    : null;
}

export function thrownErrorMessage(
  error: unknown,
  resolve: MFunctionType = mFallback,
): string | null {
  if (!(error instanceof Error)) return null;
  const text = errorI18nMessage(error);
  return text === undefined ? error.message : resolveMarkedText(text, resolve);
}

export function detailFromError(error: { readonly message: string }): {
  readonly detail: string;
  readonly i18nMessage?: MarkedText;
} {
  const text = errorI18nMessage(error);
  return text === undefined
    ? { detail: error.message }
    : { detail: error.message, i18nMessage: text };
}

export function messageFromError(error: { readonly message: string }): {
  readonly message: string;
  readonly i18nMessage?: MarkedText;
} {
  const text = errorI18nMessage(error);
  return text === undefined
    ? { message: error.message }
    : { message: error.message, i18nMessage: text };
}

export function translatableError(
  ...text: MarkedText
): Error & { readonly i18nMessage: MarkedText } {
  return Object.assign(new Error(markedTextEnglish(text)), { i18nMessage: text });
}

export function withI18nMessage<E extends Error>(
  error: E,
  ...text: MarkedText
): E & { readonly i18nMessage: MarkedText } {
  return Object.assign(error, { i18nMessage: text });
}
