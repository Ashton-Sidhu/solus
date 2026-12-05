
const FILE_NAME_BY_LANGUAGE = new Map([
  ["c++", "x.cpp"],
  ["console", "x.sh"],
  ["docker", "Dockerfile"],
  ["dockerfile", "Dockerfile"],
  ["golang", "x.go"],
  ["hcl", "x.tf"],
  ["javascript", "x.js"],
  ["markdown", "x.md"],
  ["python", "x.py"],
  ["ruby", "x.rb"],
  ["rust", "x.rs"],
  ["shell", "x.sh"],
  ["shellscript", "x.sh"],
  ["terraform", "x.tf"],
  ["typescript", "x.ts"],
]);

export function codeLanguageFileName(language: string | undefined): string {
  const name = language?.trim().toLowerCase() || "text";
  return FILE_NAME_BY_LANGUAGE.get(name) ?? `x.${name}`;
}
