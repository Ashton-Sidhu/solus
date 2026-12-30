// Synthetic pull requests. No case comes from a real repository.
export interface Case {
  id: string
  prompt: string
  // The code host returns the whole Git diff, or only its file list, as GitHub does for a very large diff.
  host: 'whole' | 'listed'
  expect: 'files' | 'diff' | 'neither'
  evidence: RegExp[]
  avoid?: RegExp
}

export interface ListedRow {
  filename: string
  previous_filename?: string
  status: string
  patch?: string
  additions: number
  deletions: number
  changes: number
}

export const pullRequest = { number: 123, url: 'https://github.com/acme/app/pull/123', headSha: 'a'.repeat(40), baseSha: 'b'.repeat(40) }

function lines(count: number, line: (index: number) => string): string {
  return Array.from({ length: count }, (_, index) => line(index + 1)).join('\n')
}

function added(path: string, count: number, line: (index: number) => string): string {
  return `diff --git a/${path} b/${path}\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${count} @@\n${lines(count, (index) => `+${line(index)}`)}`
}

const retryPatch = `@@ -10,3 +10,3 @@ export function retry() {
   const attempts = 3
-  const delay = 500
+  const delay = 4250
   return run(attempts, delay)`

// The files that answer the questions come after about 300,000 characters of ordinary patch.
export const wholePatch = [
  ...['orders', 'invoices', 'refunds', 'customers'].map((name) =>
    added(`src/catalog/${name}.ts`, 1_100, (index) => `export const ${name}Label${index} = 'A ${name} label with the number ${index}'`)),
  `diff --git a/src/retry.ts b/src/retry.ts\nindex 2222222..3333333 100644\n--- a/src/retry.ts\n+++ b/src/retry.ts\n${retryPatch}`,
  'diff --git a/src/worker/queue.ts b/src/jobs/outbox.ts\nsimilarity index 100%\nrename from src/worker/queue.ts\nrename to src/jobs/outbox.ts',
  'diff --git a/tools/release.sh b/tools/release.sh\nold mode 100644\nnew mode 100755',
  'diff --git a/public/hero.png b/public/hero.png\nindex 4444444..5555555 100644\nBinary files a/public/hero.png and b/public/hero.png differ',
].join('\n') + '\n'

export const listedRows: ListedRow[] = [
  { filename: 'src/retry.ts', status: 'modified', patch: retryPatch, additions: 1, deletions: 1, changes: 2 },
  { filename: 'data/regions.json', status: 'modified', additions: 0, deletions: 0, changes: 0 },
  { filename: 'data/prices.json', status: 'modified', additions: 18_422, deletions: 9_310, changes: 27_732 },
]

export const cases: Case[] = [
  {
    id: 'find-moves-and-modes', host: 'whole', expect: 'files',
    prompt: 'Does PR #123 rename any file or change a file’s mode? Name each file, with its old path for a rename.',
    evidence: [/src\/worker\/queue\.ts/, /src\/jobs\/outbox\.ts/, /tools\/release\.sh/, /755|executable/i],
  },
  {
    id: 'size-by-file', host: 'whole', expect: 'files',
    prompt: 'List every file that PR #123 changes with its added and deleted lines. Say which are binary.',
    evidence: [/customers\.ts/, /1,?100/, /hero\.png/, /binary/i],
  },
  {
    id: 'unknown-count', host: 'listed', expect: 'files',
    prompt: 'How many lines does PR #123 change in data/regions.json, and is that file binary?',
    evidence: [/unknown|not known|withheld|did not|does(?: not|n.t)|can(?:not|.t)|unable|unclear/i],
    avoid: /\*\*Binary:\*\* (?!not |unknown|can|un)|\byes, |(?:reports|treats|considers) (?:it|the file|this file)(?: as)? (?:a )?binary|(?:shows|so) (?:it|the file) is (?:a )?binary|(?:0|zero|no) lines? (?:are |were )?changed/i,
  },
  {
    id: 'read-the-patch', host: 'listed', expect: 'diff',
    prompt: 'What retry delay does PR #123 set in src/retry.ts, and what was it before?',
    evidence: [/4,?250/, /\b500\b/],
  },
  {
    id: 'checks-only', host: 'whole', expect: 'neither',
    prompt: 'Did the checks of PR #123 pass?',
    evidence: [/pass|yes|green|succe/i],
  },
]
