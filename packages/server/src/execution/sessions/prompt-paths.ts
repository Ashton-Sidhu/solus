import { stat } from 'node:fs/promises'
import { resolveHomePath } from '../../platform/paths'


export const PROMPT_PATH_LIMIT = 3

const PROMPT_PATH_SCAN_LIMIT = 64

export interface PromptPath {
  path: string
  explicit: boolean
}

const ATTACHMENT = /\[Attached [^\]\n]*\]|^Annotated capture: .*$/gm
const QUOTED = /(@?)(["'`])((?:~\/|\/)[^"'`\n]*)\2/g
const BARE = /(^|[\s([<@=:,])((?:~\/|\/)[^\s"'`<>()[\]{}|*?]+)/g

const TRAILING = /[.,;:!?]+$/

export function pathsNamedInPrompt(text: string, limit = PROMPT_PATH_SCAN_LIMIT): PromptPath[] {
  const found: { at: number; path: string; explicit: boolean }[] = []
  let rest = text.replace(ATTACHMENT, (match) => ' '.repeat(match.length))
  for (const match of rest.matchAll(QUOTED)) found.push({ at: match.index, path: match[3], explicit: match[1] === '@' })
  rest = rest.replace(QUOTED, (match) => ' '.repeat(match.length))
  for (const match of rest.matchAll(BARE)) found.push({ at: match.index, path: match[2], explicit: match[1] === '@' })

  const paths: PromptPath[] = []
  for (const { path, explicit } of found.sort((a, b) => a.at - b.at)) {
    const cleaned = path.trim().replace(TRAILING, '')
    if (cleaned === '/' || cleaned === '~/' || cleaned.startsWith('//')) continue
    const known = paths.find((each) => each.path === cleaned)
    if (known) {
      known.explicit ||= explicit
      continue
    }
    if (paths.length < limit) paths.push({ path: cleaned, explicit })
  }
  return paths
}

export async function attachablePromptPaths(text: string): Promise<string[]> {
  const paths: string[] = []
  for (const { path, explicit } of pathsNamedInPrompt(text)) {
    if (paths.length === PROMPT_PATH_LIMIT) break
    const entry = await stat(resolveHomePath(path)).catch(() => null)
    if (entry?.isDirectory() || (entry?.isFile() && explicit)) paths.push(path)
  }
  return paths
}
