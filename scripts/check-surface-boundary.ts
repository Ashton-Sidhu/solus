
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const COMPONENTS_ROOT = 'packages/workspace-ui/src/components'

const PORTABLE_FOLDERS = [
  'tasks/',
  'work/',
  'workspace/',
  'document-shell/',
  'session/record/',
  'insights/',
]

const RECORD_SURFACE_FOLDERS = [
  'tasks/',
  'prs/',
  'workspace/',
  'work/',
  'artifact/',
  'document-shell/',
  'document-modal/',
  'session/record/',
  'comments/',
  'github-markdown/',
]

const RECORD_SURFACE_FILES = new Set([
  'conversation/UserMessageBubble.svelte',
  'conversation/MarkdownLink.svelte',
  'conversation/MarkdownText.svelte',
  'conversation/WebLink.svelte',
  'conversation/FencedBlock.svelte',
  'conversation/HtmlBlock.svelte',
  'conversation/ToolGroupItem.svelte',
  'conversation/ThoughtRow.svelte',
  'conversation/ThoughtStep.svelte',
  'conversation/ThoughtText.svelte',
  'conversation/AnsweredQuestion.svelte',
  'ui/CodeSpan.svelte',
  'ui/ProjectFavicon.svelte',
  'ui/lib/pane-actions.svelte.ts',
  'session/TaskContextMenu.svelte',
])

const WORKSPACE_ONLY_RECORD_FILES = new Set([
  'tasks/task-page/TaskLinkPicker.svelte',
  'prs/PrDetailPanel.svelte',
  'artifact/FilePreviewStream.svelte',
])

const TAB_STATE = /\.(tabs|tabOrder|activeTabId|activeTab|selectTab|tabIdForHostSession)\b/g

const WORKSPACE_READ = /\bgetWorkspaceContext\(/g

type Failure = { path: string; line: number; detail: string }

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(svelte|ts)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) out.push(full)
  }
  return out
}

export function checkSurfaceBoundary(root = COMPONENTS_ROOT, files = walk(root)): Failure[] {
  const failures: Failure[] = []
  for (const file of files) {
    const path = relative(root, file).split(sep).join('/')
    const recordSurface = (RECORD_SURFACE_FOLDERS.some((folder) => path.startsWith(folder)) || RECORD_SURFACE_FILES.has(path)) && !WORKSPACE_ONLY_RECORD_FILES.has(path)
    if (!recordSurface && !PORTABLE_FOLDERS.some((folder) => path.startsWith(folder))) continue
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((text, index) => {
      const code = text.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '')
      if (PORTABLE_FOLDERS.some((folder) => path.startsWith(folder))) {
        for (const match of code.matchAll(TAB_STATE)) {
          failures.push({ path, line: index + 1, detail: `reads tab state \`${match[0]}\`` })
        }
      }
      if (recordSurface && WORKSPACE_READ.test(code)) {
        failures.push({ path, line: index + 1, detail: 'reads the workspace; a record surface reads `getSurfaceContext()` and asks `.workspace` first' })
      }
      WORKSPACE_READ.lastIndex = 0
    })
  }
  return failures
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  const failures = checkSurfaceBoundary(COMPONENTS_ROOT, files.length ? files : undefined)
  if (failures.length === 0) {
    console.log('surface boundary: clean')
    process.exit(0)
  }
  for (const failure of failures) console.log(`${failure.path}:${failure.line} — ${failure.detail}`)
  console.log(`\n${failures.length} surface-boundary failure(s). A portable surface reads stores and shell facts, never the tab strip: use revealSession, sessionForHostSession, or activeSession. A record surface reads getSurfaceContext().`)
  process.exit(1)
}
