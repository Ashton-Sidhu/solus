
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts']
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'build', '.solus', '.git'])
export const MAX_SOURCE_FILES = 200
export const MAX_FILE_BYTES = 512 * 1024
const MAX_TOTAL_BYTES = 4 * 1024 * 1024

export interface StepSourceFile {
  path: string
  text: string
}

export interface StepPlace {
  path: string
  line: number
  column: number
}

export function stepSourcePaths(paths: readonly string[]): string[] {
  return paths
    .filter((path) => SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension)) && !path.endsWith('.d.ts'))
    .filter((path) => !path.split('/').some((part) => SKIPPED_FOLDERS.has(part)))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_SOURCE_FILES)
}

export async function readStepSourceFiles(paths: readonly string[], readFile: (path: string) => Promise<Buffer | null>): Promise<StepSourceFile[]> {
  const files: StepSourceFile[] = []
  let total = 0
  for (const path of stepSourcePaths(paths)) {
    const bytes = await readFile(path)
    if (!bytes || bytes.length > MAX_FILE_BYTES) continue
    if (total + bytes.length > MAX_TOTAL_BYTES) break
    total += bytes.length
    files.push({ path, text: bytes.toString('utf8') })
  }
  return files
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function stepCalls(text: string, step: string): number[] {
  const pattern = new RegExp(`(?<![\\w$])[A-Za-z_$][\\w$]*\\s*\\.\\s*do\\s*\\(\\s*(['"\`])${escapeRegExp(step)}\\1`, 'g')
  return [...text.matchAll(pattern)].map((match) => match.index)
}

function workflowDeclaration(text: string, workflow: string): number | null {
  const name = escapeRegExp(workflow)
  const match = new RegExp(`(?<![\\w$])(?:${name}|(['"\`])${name}\\1)\\s*:\\s*workflow\\s*\\(`).exec(text)
  return match ? match.index : null
}

function nextWorkflowDeclaration(text: string, after: number): number {
  const pattern = /:\s*workflow\s*\(/g
  pattern.lastIndex = text.indexOf('(', after) + 1
  return pattern.exec(text)?.index ?? text.length
}

function placeOf(file: StepSourceFile, index: number): StepPlace {
  const before = file.text.slice(0, index)
  const lineStart = before.lastIndexOf('\n') + 1
  return { path: file.path, line: before.split('\n').length, column: index - lineStart + 1 }
}

export function findStepPlace(files: readonly StepSourceFile[], workflow: string, step: string): StepPlace | null {
  for (const file of files) {
    const declared = workflowDeclaration(file.text, workflow)
    if (declared === null) continue
    const next = nextWorkflowDeclaration(file.text, declared)
    const call = stepCalls(file.text, step).find((index) => index > declared && index < next)
    if (call !== undefined) return placeOf(file, call)
  }
  for (const file of files) {
    const [call] = stepCalls(file.text, step)
    if (call !== undefined) return placeOf(file, call)
  }
  return null
}
