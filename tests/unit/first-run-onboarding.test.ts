import { describe, expect, test } from 'bun:test'
import type { AgentHistoryProject } from '@solus/contracts/agent-history'
import {
  ageLabel,
  defaultCheckedProjects,
  footerFor,
  isAlreadyDone,
  nextOpenStep,
  progressLine,
  shownProjectRows,
  RECENT_PROJECT_MS,
  playsIntro,
  skipEffect,
  stepsFor,
  timeline,
  type AlreadyDoneFacts,
  type FooterFacts,
  type OnboardingStep,
} from '@solus/workspace-ui/components/onboarding/lib/onboarding-model'
import { stepCopy, type StepCopyFacts } from '@solus/workspace-ui/components/onboarding/lib/step-copy'
import { agentRow, providerMarkFor } from '@solus/workspace-ui/components/onboarding/lib/agent-rows'
import { phonePairLink } from '@solus/workspace-ui/components/onboarding/lib/phone-pairing'
import { radioArrowKey } from '@solus/workspace-ui/components/onboarding/lib/radio-keys'
import type { ProviderRow } from '@solus/workspace-ui/components/servers/lib/host-onboarding'

// The one-page onboarding (docs/plans/one-page-onboarding.md).

const NONE = new Set<OnboardingStep>()

const FACTS: FooterFacts = {
  choice: 'account',
  machineNoun: 'Mac',
  signingIn: false,
  signedIn: false,
  readyAgents: 0,
  pendingAgent: null,
  checkedProjects: 0,
  landingProject: null,
  isAddingComputer: false,
  hasUsableHosts: false,
  chosenHostLabel: null,
  cloudOffered: true,
  hasCloudHost: false,
  githubConnected: false,
  repositoryName: null,
  isBusy: false,
  pageHost: { name: 'ashton-server', isConnected: false, pairing: null },
  linkPhase: 'confirm',
}

describe('the steps of each flow', () => {
  test('the desktop asks where the setup lives first, and never links the Mac (decisions 3 and 4)', () => {
    // WHY: where the setup lives decides where settings are kept, so it comes
    // before anything is set up. A link opens a tunnel to the machine, so it is
    // the person's choice in Settings → Hosts: both setups end on the phone.
    expect(stepsFor('desktop')).toEqual(['setup', 'agents', 'projects', 'phone'])
  })

  test('a browser that a host serves offers the account first, then its host (decision 13)', () => {
    // WHY: signing in shows every host the account can use; without an account the page's server is the host.
    expect(stepsFor('host')).toEqual(['account', 'host', 'agents', 'projects'])
  })

  test('the desktop app that a link code opened asks to link first, and skips Agents and Projects when already onboarded (decision 12)', () => {
    expect(stepsFor('link')).toEqual(['link', 'agents', 'projects'])
    expect(stepsFor('link', { alreadyOnboarded: true })).toEqual(['link'])
  })

  test('the web flow is where agents run, the code, then the agents (decision 5)', () => {
    // WHY: an agent signs in on the machine itself (provider-terms-compliance.md §3.5), so
    // Agents waits for the machine; the code step runs while the machine starts.
    expect(stepsFor('cloud')).toEqual(['machine', 'code', 'agents'])
  })

  test('Skip on step 1 keeps everything on this machine; elsewhere it only moves on (decision 3)', () => {
    expect(skipEffect('setup')).toBe('choose-local')
    for (const step of ['agents', 'projects', 'phone', 'host', 'machine', 'code'] as const) expect(skipEffect(step)).toBe('next')
    // Skip on the account step goes on without an account; on the link page it is Cancel, and nothing links.
    expect(skipEffect('account')).toBe('choose-local')
    expect(skipEffect('link')).toBe('cancel')
  })

  test('the next open step is the first one not done, so an edited step returns to where the person was', () => {
    const steps = stepsFor('desktop')
    expect(nextOpenStep(steps, new Set(['setup']))).toBe('agents')
    expect(nextOpenStep(steps, new Set(['setup', 'agents', 'projects']))).toBe('phone')
    expect(nextOpenStep(steps, new Set(steps))).toBeNull()
  })
})

describe('the Draw intro (decision 8)', () => {
  const plain = { isReopened: false, prefersReducedMotion: false }

  test('a new person sees it first on the desktop and at a Solus Cloud origin', () => {
    // WHY: the web went from the loading mark straight to a blank page and then
    // the steps; the intro is the one welcome both clients share.
    expect(playsIntro('desktop', plain)).toBe(true)
    expect(playsIntro('cloud', plain)).toBe(true)
  })

  test('a web client paired to a host, a reopened step, and reduced motion do not play it', () => {
    expect(playsIntro('host', plain)).toBe(false)
    expect(playsIntro('cloud', { ...plain, isReopened: true })).toBe(false)
    expect(playsIntro('cloud', { ...plain, prefersReducedMotion: true })).toBe(false)
    expect(playsIntro('desktop', { ...plain, prefersReducedMotion: true })).toBe(false)
  })
})

describe('the timeline', () => {
  test('one step is open, done steps fold with a check, and the rest are next', () => {
    const entries = timeline({ steps: stepsFor('desktop'), open: 'projects', done: new Set(['setup', 'agents']), working: NONE, failed: NONE, signingIn: false })
    expect(entries.map((entry) => [entry.step, entry.status, entry.marker])).toEqual([
      ['setup', 'done', 'check'],
      ['agents', 'done', 'check'],
      ['projects', 'open', 'number'],
      ['phone', 'next', 'number'],
    ])
    expect(entries.filter((entry) => entry.status === 'open')).toHaveLength(1)
  })

  test('while the browser sign-in runs, step 1 spins and every other step waits on it (decision 3)', () => {
    // WHY: the account decides where logins go; an agent signed in before the
    // sign-in ends would be kept in the wrong place.
    const entries = timeline({ steps: stepsFor('desktop'), open: 'setup', done: NONE, working: NONE, failed: NONE, signingIn: true })
    expect(entries[0]).toMatchObject({ step: 'setup', status: 'open', marker: 'spinner' })
    expect(entries.slice(1).map((entry) => entry.status)).toEqual(['waiting', 'waiting', 'waiting'])
    expect(stepCopy('agents', 'waiting', COPY).detail).toBe('Opens after you sign in')
  })

  test('a done step whose work goes on in the background keeps a spinner marker', () => {
    const entries = timeline({ steps: stepsFor('cloud'), open: 'code', done: new Set(['machine']), working: new Set(['machine']), failed: NONE, signingIn: false })
    expect(entries[0]).toMatchObject({ step: 'machine', status: 'done', marker: 'spinner' })
  })

  test('a done step whose background work failed shows the failure, not a spinner or a check', () => {
    // WHY: a cloud host that did not start spun forever, and the person went
    // on to a workspace where nothing could run.
    const entries = timeline({ steps: stepsFor('cloud'), open: 'code', done: new Set(['machine']), working: NONE, failed: new Set(['machine']), signingIn: false })
    expect(entries[0]).toMatchObject({ step: 'machine', status: 'done', marker: 'failed' })
  })

  test('the header counts steps, and names an optional last step as optional', () => {
    const steps = stepsFor('desktop')
    expect(progressLine(steps, 'agents')).toBe('Step 2 of 4.')
    expect(progressLine(steps, 'phone')).toBe('Last step, and it’s optional.')
    expect(progressLine(stepsFor('cloud'), 'agents')).toBe('Step 3 of 3.')
    expect(progressLine(stepsFor('cloud'), null)).toBe('is ready.')
  })
})

describe('the footer', () => {
  test('the setup Skip hint uses the same machine name as the setup choice', () => {
    const computer = { ...FACTS, machineNoun: 'computer' }
    expect(footerFor('setup', FACTS).hint).toBe('Skip keeps everything on this Mac.')
    expect(footerFor('setup', computer).hint).toBe('Skip keeps everything on this computer.')
  })

  test('step 1 signs in with the account preselected, and waits on the browser while it runs', () => {
    expect(footerFor('setup', FACTS).primaryLabel).toBe('Sign in to Solus Cloud')
    expect(footerFor('setup', { ...FACTS, choice: 'local' }).primaryLabel).toBe('Continue')
    const waiting = footerFor('setup', { ...FACTS, signingIn: true })
    expect(waiting).toMatchObject({ primaryLabel: 'Continue', primaryEnabled: false, hint: 'Waiting for your browser…' })
  })

  test('one ready agent is enough to continue; none still lets the person skip', () => {
    expect(footerFor('agents', FACTS)).toMatchObject({ primaryEnabled: false, secondary: 'skip' })
    expect(footerFor('agents', { ...FACTS, readyAgents: 1 }).primaryEnabled).toBe(true)
    expect(footerFor('agents', { ...FACTS, pendingAgent: 'Codex' }).hint).toBe('Codex can finish later.')
  })

  test('the last desktop step starts in the first chosen project', () => {
    expect(footerFor('projects', { ...FACTS, checkedProjects: 3 }).primaryLabel).toBe('Add 3 projects')
    expect(footerFor('phone', { ...FACTS, landingProject: 'solus' }).primaryLabel).toBe('Start in solus')
  })

  test('the cloud ready state starts in the repository and offers to invite the team instead of Skip', () => {
    expect(footerFor(null, { ...FACTS, repositoryName: 'landing-page' })).toMatchObject({ primaryLabel: 'Start in landing-page', secondary: 'invite' })
  })

  test('with hosts the account can use, the primary names the chosen one (decision 5)', () => {
    expect(footerFor('machine', { ...FACTS, hasUsableHosts: true, chosenHostLabel: 'Cloud · Acme' }).primaryLabel).toBe('Use Cloud · Acme')
    expect(footerFor('machine', { ...FACTS, hasUsableHosts: true }).primaryEnabled).toBe(false)
  })

  test('with no host and no cloud host offered, the step cannot continue; Add a computer can, and names the computer once linked (decision 11)', () => {
    expect(footerFor('machine', { ...FACTS, cloudOffered: false }).primaryEnabled).toBe(false)
    // WHY: a computer installs at its own pace, so the person goes on while it links.
    expect(footerFor('machine', { ...FACTS, cloudOffered: false, isAddingComputer: true })).toMatchObject({ primaryLabel: 'Continue', primaryEnabled: true })
    expect(footerFor('machine', { ...FACTS, cloudOffered: false, isAddingComputer: true, linkedHostLabel: 'Studio Mac' })).toMatchObject({ primaryLabel: 'Use Studio Mac', hint: 'Linked and ready.', primaryEnabled: true })
  })

  test('signing in from a host’s page goes to Solus Cloud, where the account’s hosts are (decision 13)', () => {
    expect(footerFor('account', FACTS).primaryLabel).toBe('Continue to app.solus.sh')
    expect(footerFor('account', { ...FACTS, choice: 'local' }).primaryLabel).toBe('Continue')
  })

  test('the host step follows the pairing order, handles lookup failures, and gives nearby pairing the footer (decision 13)', () => {
    const pageHost = (pairing: FooterFacts['pageHost']['pairing'], extra: Partial<FooterFacts['pageHost']> = {}) => ({
      ...FACTS,
      pageHost: { name: 'ashton-server', isConnected: false, pairing, ...extra },
    })
    // WHY: while the automatic way runs, there is nothing for the person to submit.
    expect(footerFor('host', pageHost('connecting')).primaryEnabled).toBe(false)
    expect(footerFor('host', pageHost('ssh-target')).primaryLabel).toBe('Connect over SSH')
    expect(footerFor('host', pageHost('fallback'))).toMatchObject({ primaryLabel: 'Pair', primaryEnabled: true, secondary: 'skip' })
    expect(footerFor('host', pageHost(null, { lookupError: true }))).toMatchObject({ primaryLabel: 'Try again', primaryEnabled: true })
    expect(footerFor('host', pageHost(null, { isConnected: true }))).toMatchObject({ primaryLabel: 'Continue', primaryEnabled: true })
    // WHY: pairing a nearby computer while the page's host is already connected still submits through the footer.
    expect(footerFor('host', pageHost('fallback', { isConnected: true, pairingName: 'studio-mac' })))
      .toMatchObject({ primaryLabel: 'Pair', primaryEnabled: true, secondary: 'cancel', hint: 'The code is on studio-mac.' })
  })

  test('the link page links only on the person’s click, disables expired or used codes, and Cancel links nothing (decision 12)', () => {
    expect(footerFor('link', FACTS)).toMatchObject({ primaryLabel: 'Link this computer', primaryEnabled: true, secondary: 'cancel' })
    expect(footerFor('link', { ...FACTS, linkPhase: 'checking' })).toMatchObject({ primaryEnabled: false, secondary: 'cancel' })
    expect(footerFor('link', { ...FACTS, linkPhase: 'linking' })).toMatchObject({ primaryEnabled: false, secondary: null })
    expect(footerFor('link', { ...FACTS, linkPhase: 'expired' })).toMatchObject({ primaryEnabled: false, secondary: 'cancel' })
    expect(footerFor('link', { ...FACTS, linkPhase: 'used' })).toMatchObject({ primaryEnabled: false, secondary: 'cancel' })
  })

  test('the code step needs GitHub, then a repository, before it can clone', () => {
    expect(footerFor('code', FACTS).primaryLabel).toBe('Connect GitHub')
    expect(footerFor('code', { ...FACTS, githubConnected: true }).primaryEnabled).toBe(false)
    expect(footerFor('code', { ...FACTS, githubConnected: true, repositoryName: 'api' })).toMatchObject({ primaryLabel: 'Clone and start', primaryEnabled: true })
  })

  test('a running action disables the primary, so Enter cannot start it twice', () => {
    expect(footerFor('projects', { ...FACTS, isBusy: true }).primaryEnabled).toBe(false)
  })
})

describe('projects from agent history (decision 6)', () => {
  const now = Date.UTC(2026, 10, 26)
  const project = (name: string, daysAgo: number, extra: Partial<AgentHistoryProject> = {}): AgentHistoryProject => ({
    path: `/Users/a/${name}`,
    name,
    sources: ['claude-code'],
    threadCount: 1,
    lastUsedAt: now - daysAgo * 86_400_000,
    exists: true,
    isProject: false,
    ...extra,
  })

  test('every folder the button counts has its check on screen', () => {
    // WHY: five recent folders are checked but four rows show; a hidden check
    // made "Add 5 projects" disagree with the four checks in view.
    const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ path: `/Users/a/${name}` }))
    const checked = new Set(['/Users/a/a', '/Users/a/e'])
    expect(shownProjectRows(rows, checked, false).map((row) => row.path)).toEqual(['/Users/a/a', '/Users/a/b', '/Users/a/c', '/Users/a/d', '/Users/a/e'])
    expect(shownProjectRows(rows, checked, true)).toHaveLength(6)
  })

  test('the recent folders are checked; old, missing, and already added folders are not', () => {
    const checked = defaultCheckedProjects([
      project('old', RECENT_PROJECT_MS / 86_400_000 + 1),
      project('solus', 0),
      project('gone', 1, { exists: false }),
      project('added', 1, { isProject: true }),
      project('t3code', 3),
    ], now)
    expect(checked).toEqual(['/Users/a/solus', '/Users/a/t3code'])
  })

  test('at most five are checked, newest first', () => {
    const many = Array.from({ length: 8 }, (_, index) => project(`p${index}`, index))
    expect(defaultCheckedProjects(many, now)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4'].map((name) => `/Users/a/${name}`))
  })

  test('the age fits the row’s trailing lane', () => {
    expect([0, 3, 14, 90].map((days) => ageLabel(now - days * 86_400_000, now))).toEqual(['today', '3d', '2w', '3mo'])
  })
})

const COPY: StepCopyFacts = {
  flow: 'desktop',
  choice: 'local',
  email: null,
  machineNoun: 'Mac',
  readyAgentNames: ['Claude Code'],
  laterAgentNames: ['Codex'],
  projectNames: ['solus', 'solus-cloud', 't3code'],
  machine: { isWorking: true, summary: 'Starting in the background · about a minute' },
  pageHostName: 'ashton-server',
  isPairingPageHost: false,
  repository: null,
  folded: new Set(),
}

describe('a step with nothing left to do folds as done (decision 10)', () => {
  const now = Date.UTC(2026, 10, 26)
  const NOTHING: AlreadyDoneFacts = {
    flow: 'desktop', isSignedIn: false, hasEveryHostAgent: false, history: null, now,
    hasPageHost: false, hasMachineAgent: false, hasCloudProject: false,
  }
  const folder = (isProject: boolean, daysAgo = 0): AgentHistoryProject => ({
    path: `/Users/a/${isProject ? 'added' : 'new'}-${daysAgo}`, name: 'x', sources: ['codex'], threadCount: 1,
    lastUsedAt: now - daysAgo * 86_400_000, exists: true, isProject,
  })

  test('nothing folds on facts that are false or not known yet', () => {
    const steps: OnboardingStep[] = ['setup', 'account', 'host', 'link', 'agents', 'projects', 'phone', 'machine', 'code']
    expect(steps.filter((step) => isAlreadyDone(step, NOTHING))).toEqual([])
  })

  test('on a second device the account and this Mac answer the desktop steps', () => {
    const facts = { ...NOTHING, isSignedIn: true, hasEveryHostAgent: true, history: [folder(true)] }
    expect((['setup', 'agents', 'projects'] as const).every((step) => isAlreadyDone(step, facts))).toBe(true)
  })

  test('one agent signed in is not enough to fold the desktop Agents step', () => {
    // WHY: the step is where the second agent signs in on this Mac.
    expect(isAlreadyDone('agents', { ...NOTHING, hasMachineAgent: true })).toBe(false)
  })

  test('Projects folds only when every recent folder is a project already, never for a first-time person', () => {
    expect(isAlreadyDone('projects', { ...NOTHING, history: [] })).toBe(false)
    expect(isAlreadyDone('projects', { ...NOTHING, history: [folder(true), folder(false, 1)] })).toBe(false)
    expect(isAlreadyDone('projects', { ...NOTHING, history: [folder(true), folder(false, 60)] })).toBe(true)
  })

  test('the cloud steps fold on what the account and the chosen machine already have, except where its agents run (decision 5)', () => {
    const cloud = { ...NOTHING, flow: 'cloud' as const, hasMachineAgent: true, hasCloudProject: true }
    expect((['agents', 'code'] as const).every((step) => isAlreadyDone(step, cloud))).toBe(true)
    // WHY: step 1 shows the hosts the account can use, so the person sees them and chooses.
    expect(isAlreadyDone('machine', cloud)).toBe(false)
    expect(isAlreadyDone('setup', { ...cloud, isSignedIn: true })).toBe(false)
  })

  test('the page’s host folds when it connected with no pairing; the account step and the link never fold', () => {
    const host = { ...NOTHING, flow: 'host' as const, hasPageHost: true }
    expect(isAlreadyDone('host', host)).toBe(true)
    expect(isAlreadyDone('account', host)).toBe(false)
    expect(isAlreadyDone('link', { ...NOTHING, flow: 'link' })).toBe(false)
  })

  test('the phone step never folds', () => {
    expect(isAlreadyDone('phone', { ...NOTHING, isSignedIn: true })).toBe(false)
  })
})

describe('the words of a folded step', () => {
  test('a done step says what was decided, in one line', () => {
    expect(stepCopy('setup', 'done', COPY)).toMatchObject({ title: 'This Mac only', editLabel: 'Change' })
    // WHY: the step's check mark is the state; the line names the agents, never "ready" or "connected".
    expect(stepCopy('agents', 'done', COPY).detail).toBe('Claude Code · Codex later')
    expect(stepCopy('agents', 'done', { ...COPY, flow: 'cloud', readyAgentNames: ['Claude Code', 'Codex', 'Google Antigravity'] }).detail)
      .toBe('Claude Code, Codex and Google Antigravity')
    expect(stepCopy('projects', 'done', COPY).detail).toBe('solus, solus-cloud, t3code')
  })

  test('a step that opened folded says what was already true, not what was skipped', () => {
    const folded = { ...COPY, projectNames: [], folded: new Set<OnboardingStep>(['projects', 'code']) }
    expect(stepCopy('projects', 'done', folded).detail).toBe('Your recent folders are projects already')
    expect(stepCopy('code', 'done', { ...folded, flow: 'cloud' }).detail).toBe('Your projects are in Solus Cloud already')
  })

  test('a cloud host that still starts offers Change, not Edit', () => {
    expect(stepCopy('machine', 'done', { ...COPY, flow: 'cloud' }).editLabel).toBe('Change')
  })

  test('a skipped host step that is not paired says so; a paired one leaves it to the check mark', () => {
    expect(stepCopy('host', 'done', { ...COPY, isPageHostConnected: false }).detail).toBe('Not paired yet')
    expect(stepCopy('host', 'done', { ...COPY, isPageHostConnected: true }).detail).toBe('')
  })
})

describe('an agent row in the Agents step (§3.1)', () => {
  test("each row shows its agent's own logo", () => {
    // WHY: the Antigravity row passed its setup id `agy` as the mark, which no mark knows, so it drew no logo.
    expect([providerMarkFor('claude'), providerMarkFor('codex'), providerMarkFor('agy')]).toEqual(['claude', 'codex', 'antigravity'])
  })

  const row = (state: ProviderRow['state']): ProviderRow => ({ id: 'codex', label: 'Codex', detail: 'Installed · not signed in', state, actionLabel: 'Sign in' })

  test('a host that is not signed in offers its own sign-in', () => {
    expect(agentRow({ row: row('available'), verification: undefined, machineNoun: 'Mac' }).trailing)
      .toEqual({ kind: 'action', text: 'Sign in' })
  })

  test('a signed-in host shows a check, and its login stays on the host in either setup', () => {
    // WHY (decision 7): cloud hosts sign in on their own, so the row never speaks of the account.
    // The status is the check alone; its words are for a screen reader (AgentRow).
    expect(agentRow({ row: row('done'), verification: undefined, machineNoun: 'Mac' }))
      .toEqual({ detail: '', trailing: { kind: 'ready', text: 'Signed in on this Mac' } })
    expect(agentRow({ row: row('available'), verification: undefined, machineNoun: 'Mac' }).detail).toBe('')
  })

  test('a relayed login waits on the browser', () => {
    const verification = { verificationUrl: 'https://auth.openai.com/device', userCode: 'ABCD-1234', requiresCodeInput: false }
    expect(agentRow({ row: row('busy'), verification, machineNoun: 'Mac' }).trailing.text).toBe('Finish in your browser')
  })
})

describe('small interaction rules', () => {
  test('the phone pairs over the local network, never through a loopback address', () => {
    const loopback = { kind: 'loopback' as const, host: '127.0.0.1', port: 4100 }
    const lan = { kind: 'lan' as const, host: '192.168.1.4', port: 4100 }
    expect(phonePairLink([loopback], 'token')).toBeNull()
    expect(phonePairLink([loopback, lan], 'token')).toContain('192.168.1.4')
    expect(phonePairLink([lan], null)).toBeNull()
  })

  test('arrow keys move through a radio group, wrap, and recover when nothing is selected yet', () => {
    expect(radioArrowKey('ArrowDown', ['account', 'local'], 'account')).toBe('local')
    expect(radioArrowKey('ArrowDown', ['account', 'local'], 'local')).toBe('account')
    expect(radioArrowKey('ArrowUp', ['account', 'local'], 'account')).toBe('local')
    expect(radioArrowKey('ArrowDown', ['a', 'b'], null)).toBe('a')
    expect(radioArrowKey('ArrowUp', ['a', 'b'], null)).toBe('b')
    expect(radioArrowKey('ArrowDown', ['a', 'b'], 'filtered-out')).toBe('a')
    expect(radioArrowKey('Enter', ['account', 'local'], 'account')).toBeNull()
  })
})
