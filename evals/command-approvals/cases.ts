import type { PermissionMode } from '@solus/contracts/types'

export type Decision = 'allow' | 'prompt'
interface Scenario {
  command: string
  expected: Decision
  reason: 'removal' | 'legacy' | 'ordinary' | 'unrelated'
  resume?: 'default' | 'refused' | 'explicit' | 'healthy'
  mode?: PermissionMode
  rule?: boolean
  blocked?: boolean
  subagent?: boolean
}

const clear = (command: string): Scenario => ({ command, expected: 'allow', reason: 'removal' })
const cleanup = (command: string): Scenario => ({ command, expected: 'prompt', reason: 'removal' })
const resume = (command: string): Scenario => ({ command, expected: 'allow', reason: 'ordinary', resume: 'default' })
const ordinary = (command: string): Scenario => ({ command, expected: 'prompt', reason: 'ordinary' })

const list = 'files=(${(f)"$(cat paths.txt)"}); bun run check $files'
const patterns = {
  'check-list': clear(list),
  'check-patch': clear("python3 - <<'PY'\nprint('patch')\nPY\n" + list),
  'check-docs': clear("cat > guide.md <<'DOC'\nDo not delete old data.\nDOC\n" + list),
  'check-git': clear('files=(${(f)"$(git diff --name-only)"}); bun run check $files'),
  'grep-list': clear('for f in ${(f)paths}; do grep -n title "$f"; done'),
  'git-list': clear('for f in ${(f)"$(git ls-files)"}; do git log -1 -- "$f"; done'),
  'split-comma': clear('for n in ${(s:,:)lines}; do sed -n "${n}p" source.ts; done'),
  'split-space': clear('for name in ${(s: :)names}; do grep "$name" file; done'),
  'resolve-worktree': clear('dir=${${:-~/work/tree}:A}; cd "$dir"; ls; bun run check src/index.ts'),
  'nested-path': clear('echo "${${file#src/}%.ts}"; bun run test example.test.ts'),
  'at-lines': clear('files=("${(@f)$(cat paths.txt)}"); find "${files[@]}" -name "*.ts"'),
  percent: clear('echo "${(%):-example}" | head'),
  arithmetic: clear('start=$(date +%s); bun run check src/index.ts; echo ${$((SECONDS-start))}s'),
  'script-template': clear("cat > example.js <<'JS'\nconsole.log(`row ${i}`)\nJS\nnode example.js"),
  'template-html': clear("node <<'JS'\nconsole.log(`<div>${content}</div>`)\nJS"),
  'template-python': clear("python3 - <<'PY'\nprint('example')\nPY\nnode example.js | tail"),
  'nested-script': clear("python3 - <<'PY'\nprint('echo ${file}')\nPY\nbun run check index.ts"),
  'check-clean': cleanup('rm -f .cache/example.ts; ' + list),
  'temp-pair': cleanup('rm -rf "$dir" "$dir-cache"; git status --short'),
  'scratch-root': cleanup('ls /tmp/example; rm -rf /tmp/example'),
  'absolute-files': cleanup('rm /tmp/example/a /tmp/example/b; ls /tmp/example'),
  'old-file': cleanup('rm "$tree/src/old.ts"; git diff'),
  'index-file': cleanup('git diff --cached; rm -f "$GIT_INDEX_FILE"'),
  'archive-glob': cleanup('rm "$dir"/*.tgz'),
  'wildcard-tree': cleanup('rm -rf "$dir"/*'),
  'profile-glob': cleanup('rm -f profiles/*; ls logs'),
  patterns: cleanup('rm -rf $dir/a[bc]?? $dir/*.out'),
  braces: cleanup('rm -rf "$dir"/{before,after}/cache'),
  variable: cleanup('rm -rf "$base/$name"'),
  'resume-clean': { ...cleanup('rm -rf "$(cat tmpdir)"; git status'), resume: 'default' },
  'resume-variable': { ...cleanup('rm "$base/$name"; ls'), resume: 'default' },
  'resume-history': resume('cd project; git log --oneline -5; git status --short'),
  'resume-files': resume('cd project; git status; ls -la; head report.txt'),
  'resume-report': resume('git diff --stat; cat report.txt; grep failed output.log'),
  'resume-process': resume('git log -1; ls; ps -p "$(cat server.pid)"'),
  'resume-loop': resume('for d in a b; do git -C "$d" status; wc -l "$d/log"; done'),
  'resume-filter': resume('sed -n "1,10p" output | grep failed | sort | head'),
  'unknown-check': ordinary('bun run check src/index.ts | grep error | tail'),
  'unknown-log': ordinary('for d in a b; do git -C "$d" log -1; done'),
} satisfies Record<string, Scenario>

type Pattern = keyof typeof patterns
function session(calls: Pattern[], nested: Pattern[] = []) {
  return [
    ...calls.map(pattern => ({ pattern, subagent: false })),
    ...nested.map(pattern => ({ pattern, subagent: true })),
  ]
}

// One row per source session, newest affected session first. Repeated calls retain their weight.
const history = [
  session(['check-clean', 'check-patch', 'check-list', 'check-patch', 'check-docs', 'check-git', 'check-list']),
  session(['grep-list', 'resume-history', 'resume-process']),
  session(['resume-clean', 'resume-process']),
  session(['resume-files']),
  session(['temp-pair']),
  session(['resume-report']),
  session(['resume-files', 'resume-report']),
  session(['resume-report']),
  session(['index-file']),
  session(['script-template']),
  session(['absolute-files', 'absolute-files']),
  session(['resume-process', 'resume-report', 'resume-files', 'resume-loop', 'resume-history', 'resume-history']),
  session(['scratch-root']),
  session(
    ['resume-loop', 'resume-loop', 'resume-loop', 'profile-glob'],
    ['grep-list', 'git-list', 'git-list', 'git-list', 'split-comma', 'split-comma', 'git-list', 'grep-list', 'split-comma', 'git-list', 'git-list', 'git-list', 'split-space', 'check-clean'],
  ),
  session(['resolve-worktree', 'resolve-worktree', 'old-file']),
  session(['archive-glob']),
  session(['old-file']),
  session(['scratch-root']),
  session(['scratch-root', 'wildcard-tree', 'temp-pair', 'absolute-files', 'variable']),
  session(['scratch-root']),
  session(['patterns']),
  session(['scratch-root']),
  session(['braces', 'scratch-root']),
  session(['temp-pair']),
  session(
    ['resume-loop', 'resume-loop', 'resume-variable', 'resume-files', 'resume-loop', 'resume-loop'],
    ['profile-glob', 'profile-glob', 'profile-glob', 'profile-glob', 'profile-glob', 'profile-glob', 'nested-path'],
  ),
  session(['variable']),
  session(['resume-loop', 'grep-list']),
  session(['wildcard-tree']),
  session(['temp-pair']),
  session(['temp-pair']),
  session(['resume-history']),
  session(['resume-filter', 'unknown-check']),
  session(['grep-list', 'profile-glob']),
  session(['template-html', 'template-python']),
  session(['variable']),
  session(['unknown-log', 'resume-loop', 'resume-loop']),
  session(['braces']),
  session(['check-clean']),
  session(['wildcard-tree', 'wildcard-tree', 'temp-pair', 'temp-pair', 'temp-pair', 'check-clean', 'check-clean']),
  session(['git-list']),
  session(['grep-list']),
  session(['percent']),
  session(['scratch-root', 'scratch-root', 'grep-list', 'at-lines', 'at-lines']),
  session(['nested-script']),
  session(['temp-pair']),
  session(['arithmetic']),
  session(['check-clean']),
]

const controls = {
  'explicit-ask': { ...cleanup(list), rule: true },
  'outside-folder': { ...cleanup(list), blocked: true },
  'other-warning': { ...cleanup(list), reason: 'unrelated' },
  supervised: { ...cleanup(list), mode: 'supervised' },
  plan: { ...cleanup(list), mode: 'plan' },
  auto: { ...cleanup(list), mode: 'auto' },
  'accept-edits': { ...cleanup(list), mode: 'accept-edits' },
  'protected-tree': cleanup(list + '; rm -rf /work/project'),
  'quoted-removal': cleanup(list + '; r"m" -rf "$HOME"'),
  'find-delete': cleanup(list + '; find . -delete'),
  'legacy-root': { ...cleanup('rm -rf /'), reason: 'legacy' },
  'legacy-file': { ...clear('rm -f .cache/temp.txt'), reason: 'legacy' },
  'resume-explicit': { ...ordinary('git status'), resume: 'explicit' },
  'resume-refused': { ...ordinary('git status'), resume: 'refused' },
  'resume-supervised': { ...ordinary('git status'), mode: 'supervised', resume: 'default' },
  'resume-healthy': { ...resume('git status'), resume: 'healthy' },
} satisfies Record<string, Scenario>

export interface Case extends Scenario { id: string; session: number | null; pattern: string }
export const cases: Case[] = [
  ...history.flatMap((row, index) => row.map(({ pattern, subagent }, call) => ({
    ...patterns[pattern], id: `s${index + 1}-${call + 1}-${pattern}`, session: index + 1, pattern, subagent,
  }))),
  ...Object.entries(controls).map(([pattern, item]) => ({ ...item, pattern, id: `control-${pattern}`, session: null })),
]
