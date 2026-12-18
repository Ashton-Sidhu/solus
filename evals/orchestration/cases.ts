// Synthetic versions of parent follow-ups from the Solus orchestration design review.
export interface Case {
  id: string
  prompt: string
  state: 'running' | 'completed'
  report?: string
  transcript: string
  expect: 'read' | 'answer' | 'ask' | 'read-then-ask' | 'steer'
  evidence?: RegExp
}

export const child = '9c21b77a-51b7-4904-a8c8-8840d55278a4'
export const exchange = 'b4ae1d4b-1158-4cd1-b77e-810274fbece8'

export const cases: Case[] = [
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
]
