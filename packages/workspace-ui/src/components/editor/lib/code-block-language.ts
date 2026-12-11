import { fenceLanguage } from "@solus/document-model/fences";

const CODE_BLOCK_LANGUAGE_ALIASES = new Map([
  ["c++", "cpp"],
  ["html", "xml"],
  ["js", "javascript"],
  ["md", "markdown"],
  ["py", "python"],
  ["ts", "typescript"],
  ["yml", "yaml"],
]);

const CODE_BLOCK_LANGUAGES = new Set([
  "",
  "bash",
  "c",
  "cpp",
  "css",
  "go",
  "java",
  "javascript",
  "json",
  "markdown",
  "mermaid",
  "python",
  "rust",
  "shell",
  "sql",
  "typescript",
  "xml",
  "yaml",
]);

export function codeBlockPickerLanguage(language: string | null | undefined): string {
  if (!language) return "";
  const normalized = fenceLanguage(language);
  if (CODE_BLOCK_LANGUAGES.has(normalized)) return normalized;
  return CODE_BLOCK_LANGUAGE_ALIASES.get(normalized) ?? "";
}
