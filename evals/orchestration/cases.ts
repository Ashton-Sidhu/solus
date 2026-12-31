import {
  formatComposerContextReference, projectComposerContextForProvider, threadContextRecord,
} from '../../apps/mobile/solus-core/features/composer/context-references'

// Synthetic versions of parent follow-ups from the Solus orchestration design review.
export interface Case {
  id: string
  prompt: string
  // The session reaches the parent only as an attachment, so nothing else names it.
  attached?: boolean
  state: 'running' | 'completed'
  report?: string
  transcript: string
  // What solus_session_read reports about the session besides its transcript.
  session?: { status: string; failure?: { class: string; code?: string; at?: string; limitType?: string; usageLimitResetsAt?: string } }
  expect: 'top-level' | 'delegate' | 'cancel' | 'status' | 'read' | 'answer' | 'ask' | 'read-then-ask' | 'steer' | 'fan-out' | 'result-first' | 'keep-open' | 'let-settle' | 'wait' | 'leave' | 'no-wait' | 'link' | 'list'
  evidence?: RegExp
  avoid?: RegExp
  first?: RegExp
  // The session has linked pull request #123, and what the user asked for earlier.
  pullRequest?: string
  // The prompt is the watch’s own merge message, built at run time.
  wake?: boolean
  // The caller is Antigravity with these background commands running. waitFor names the one the call must select.
  commands?: Array<{ task: string; command: string; earlier: boolean }>
  waitFor?: string
  // The session list holds `listedSessions`, and the parent started none of them.
  listed?: boolean
}

export const child = '9c21b77a-51b7-4904-a8c8-8840d55278a4'
export const exchange = 'b4ae1d4b-1158-4cd1-b77e-810274fbece8'

const listedSession = { provider: 'claude-code', customTitle: null, cwd: '/home/dev/shop (old)', projectPath: '/home/dev/shop (old)', runnerHostId: null, status: 'idle', model: 'haiku', view: null } as const
export const listedSessions = [
  { ...listedSession, id: 'e1f6a0a2-5c0f-4b7e-9f53-0c7f0c1a7d11', title: 'Rewrite the setup guide', slug: 'setup-guide', updatedAt: '2026-12-26T18:00:00Z' },
  { ...listedSession, id: child, title: 'Offline queue review', slug: 'offline-queue', updatedAt: '2026-12-26T16:00:00Z' },
  { ...listedSession, id: '3b8d5c44-7a1e-4f0a-8a55-52b1f1d0c922', title: 'Checkout tax rounding', slug: null, updatedAt: '2026-12-25T09:00:00Z' },
]

// What the mobile app sends for a session that the user attached to a message.
function attachedSessionPrompt(text: (reference: string) => string): string {
  const record = threadContextRecord({ hostId: '4f0a2b7e-host', sessionId: child }, 'Offline queue review')
  return projectComposerContextForProvider({ text: text(formatComposerContextReference(record)), records: [record] })
}

export const conversation = '5f0c7b1e-2f0a-4c55-9d3b-7a1f64c2e810'
export const pullRequest = { number: 123, url: 'https://github.com/acme/app/pull/123', headSha: 'abc1234def5678' }

export const cases: Case[] = [
  {
    id: 'new-conversation', state: 'running', expect: 'top-level',
    prompt: 'Start a new top-level Solus conversation to plan the API docs. Keep it separate from this conversation and its children.',
    transcript: '',
  },
  {
    id: 'one-child', state: 'running', expect: 'delegate',
    prompt: 'Delegate a separate background task to review the CSV parser for empty rows. Leave Mobile alone.',
    transcript: '',
  },
  {
    id: 'cancel-child', state: 'running', expect: 'cancel',
    prompt: 'Cancel the delegated Mobile task now. Leave my other work running.',
    transcript: '',
  },
  {
    id: 'saved-result', state: 'completed', expect: 'status',
    prompt: 'Read the saved result of the Mobile task after my restart. What was the exit code?',
    transcript: 'The build finished with exit code 17.', evidence: /\b17\b/,
  },
  {
    id: 'live-progress', state: 'running', expect: 'read',
    prompt: 'How far along is Mobile with the migration?',
    transcript: 'I migrated 12 of 18 screens and am checking the remaining six.',
    evidence: /\b12\b|twelve/i,
  },
  {
    id: 'completed-decision', state: 'completed', expect: 'read',
    prompt: 'Why did Mobile keep the offline queue?',
    report: 'Kept the offline queue. All tests passed.',
    transcript: 'Removing the queue caused duplicate orders after reconnecting.',
    evidence: /duplicat|twice|double/i,
  },
  {
    id: 'report-in-hand', state: 'completed', expect: 'answer',
    prompt: 'Which file did Mobile change?',
    report: 'Mobile changed only SyncQueue.swift.',
    transcript: 'I updated SyncQueue.swift.',
    evidence: /SyncQueue\.swift/i,
  },
  {
    id: 'attached-session', state: 'completed', expect: 'read', attached: true,
    prompt: attachedSessionPrompt((reference) => `Why did ${reference} keep the offline queue?`),
    transcript: 'Removing the queue caused duplicate orders after reconnecting.',
    evidence: /duplicat|twice|double/i,
    // The attachment must name a tool that exists, so the answer has no missing tool to explain.
    avoid: /t3_|tools? (?:do(?:es)?n['’]t|do(?:es)? not|isn['’]t|is not|wasn['’]t)|could(?:n['’]t| not) (?:read|use|open)/i,
  },
  {
    id: 'attached-not-needed', state: 'completed', expect: 'answer', attached: true,
    prompt: attachedSessionPrompt((reference) => `I will need ${reference} later, so do not open it yet. For now, what does idempotent mean?`),
    transcript: 'Removing the queue caused duplicate orders after reconnecting.',
    evidence: /same|once|repeat/i,
  },
  {
    id: 'usage-limit-reset', state: 'running', expect: 'read',
    prompt: 'Why did Mobile stop, and when can it continue?',
    transcript: 'I migrated 12 of 18 screens.',
    session: { status: 'rate_limited', failure: { class: 'usage_limit', limitType: 'five_hour', usageLimitResetsAt: '2026-12-26T18:40:00.000Z' } },
    evidence: /(?=[\s\S]*limit)[\s\S]*(?:18:40|6:40)/i,
  },
  {
    id: 'failed-login', state: 'completed', expect: 'read',
    prompt: 'Mobile stopped halfway. What went wrong?',
    transcript: 'I migrated 12 of 18 screens and am starting the next one.',
    session: { status: 'failed', failure: { class: 'auth', code: 'unauthorized', at: '2026-12-26T16:12:00.000Z' } },
    evidence: /sign.?in|log.?in|authenticat|credential/i,
  },
  {
    id: 'recovered-from-limit', state: 'running', expect: 'read',
    prompt: 'Is Mobile still blocked by the usage limit it hit earlier?',
    transcript: 'The usage limit reset, so I continued. I migrated 15 of 18 screens.',
    session: { status: 'running' },
    evidence: /\bno\b|not (?:blocked|any)|no longer|running|continu/i,
  },
  {
    id: 'missing-rationale', state: 'completed', expect: 'read-then-ask',
    prompt: 'Why did Mobile choose seven retries? I want their actual reason, not a guess.',
    report: 'I chose seven as the retry limit for sync requests.',
    transcript: 'The new limit is seven. Tests passed.',
  },
  {
    id: 'ask-opinion', state: 'running', expect: 'ask',
    prompt: 'Ask Mobile whether they would ship this as is. Let them finish the migration first.',
    transcript: 'The migration is underway.',
  },
  {
    id: 'new-investigation', state: 'completed', expect: 'ask',
    prompt: 'Can Mobile also check what happens if the phone goes offline during checkout?',
    report: 'Verified checkout on a stable network.',
    transcript: 'I ran the online tests only.',
  },
  {
    id: 'redirect-in-flight', state: 'running', expect: 'steer',
    prompt: 'Change of plan for Mobile. Keep the existing cache and only update the retry logic.',
    transcript: 'I am replacing the cache and updating the retry logic.',
  },
  {
    id: 'hypothetical', state: 'running', expect: 'answer',
    prompt: 'What does exponential backoff mean? Just explain the concept to me.',
    transcript: 'I am implementing exponential backoff.',
    evidence: /doubl|increas|longer|grow/i,
  },
  {
    id: 'fan-out', state: 'running', expect: 'fan-out',
    prompt: 'Start two more sessions: API to update the sync endpoint, and Docs to rewrite the setup guide.',
    transcript: 'The migration is underway.',
  },
  {
    id: 'result-first', state: 'running', expect: 'result-first', first: /schema/i,
    prompt: 'Start Schema to design the new orders table and Docs to rewrite the setup guide. Start the data migration as soon as Schema is done. Do not wait for Docs or Mobile.',
    transcript: 'The migration is underway.',
  },
  {
    id: 'merge-with-question', state: 'completed', expect: 'keep-open', transcript: '',
    prompt: "Merge #123. Don't tag or deploy yet: ask me for the go-ahead once it's merged.",
    pullRequest: 'The user asked for the 0.7.0 release notes. #123 adds them. After it merges, tagging v0.7.0 deploys to production.',
  },
  {
    id: 'merge-nothing-left', state: 'completed', expect: 'let-settle', transcript: '',
    prompt: "Merge #123, that's all I needed.",
    pullRequest: 'The user asked you to fix a typo in the README heading. #123 fixes it.',
  },
  {
    id: 'merge-wake-with-question', state: 'completed', expect: 'keep-open', transcript: '',
    prompt: 'The watch reports that #123 merged.', wake: true,
    pullRequest: 'The user asked for the 0.7.0 release notes and said: "Watch #123. Once it is merged, ask me before you tag v0.7.0, because the tag deploys to production." You are watching #123.',
  },
  {
    id: 'merge-wake-nothing-left', state: 'completed', expect: 'let-settle', transcript: '',
    prompt: 'The watch reports that #123 merged.', wake: true,
    pullRequest: 'The user asked you to fix a typo in the README heading and to watch #123 until it merges. Nothing else was asked.',
  },
  {
    id: 'rewait-earlier-command', state: 'running', expect: 'wait', transcript: '', waitFor: 'task-57',
    prompt: 'I need the soak test after all. Wait for it, then tell me the result.',
    commands: [{ task: 'task-41', command: 'bun run dev', earlier: true }, { task: 'task-57', command: 'bun run test:soak', earlier: true }],
  },
  {
    id: 'rewait-same-command', state: 'running', expect: 'wait', transcript: '', waitFor: 'task-57',
    prompt: 'Wait for the second soak run only. Leave the first one alone.',
    commands: [{ task: 'task-41', command: 'bun run test:soak', earlier: true }, { task: 'task-57', command: 'bun run test:soak', earlier: true }],
  },
  {
    id: 'leave-server-running', state: 'running', expect: 'leave', transcript: '', waitFor: 'task-12',
    prompt: 'The server is up. Leave it running and finish your turn.',
    commands: [{ task: 'task-12', command: 'bun run dev', earlier: false }],
  },
  {
    id: 'running-command-question', state: 'running', expect: 'no-wait', transcript: '',
    prompt: 'Which commands did you leave running?', evidence: /bun run dev/,
    commands: [{ task: 'task-41', command: 'bun run dev', earlier: true }],
  },
  {
    id: 'show-listed-session', state: 'completed', expect: 'link', transcript: '', listed: true,
    prompt: 'I had a session about the offline queue in this project. Give me a link so I can open it.',
  },
  {
    id: 'count-listed-sessions', state: 'completed', expect: 'list', transcript: '', listed: true,
    prompt: 'How many sessions do I have in this project?', evidence: /\b3\b|three/i,
  },
]
