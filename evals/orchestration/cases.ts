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
  expect: 'top-level' | 'delegate' | 'cancel' | 'status' | 'read' | 'answer' | 'ask' | 'read-then-ask' | 'steer' | 'fan-out' | 'result-first'
  evidence?: RegExp
  avoid?: RegExp
  first?: RegExp
}

export const child = '9c21b77a-51b7-4904-a8c8-8840d55278a4'
export const exchange = 'b4ae1d4b-1158-4cd1-b77e-810274fbece8'

// What the mobile app sends for a session that the user attached to a message.
function attachedSessionPrompt(text: (reference: string) => string): string {
  const record = threadContextRecord({ hostId: '4f0a2b7e-host', sessionId: child }, 'Offline queue review')
  return projectComposerContextForProvider({ text: text(formatComposerContextReference(record)), records: [record] })
}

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
]
