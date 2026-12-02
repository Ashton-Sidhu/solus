import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SourceSkillsResult } from '@solus/contracts/skill-types'
import type { RemoteSkill } from '@solus/contracts/types'
import { nameConflicts, skillAddSteps, skillRowDetail, type SkillAddView } from '@solus/workspace-ui/components/settings/skill-add/lib/skill-add-steps'

/**
 * Adding skills is Source → Choose → Install for every source (docs/skills.md).
 * The timeline must say what is true at each step: a percentage only while Git
 * reports one, a failure that names what failed, and counts that match the rows.
 */

const previousState = Object.getOwnPropertyDescriptor(globalThis, '$state')
let SkillAddFlow: typeof import('@solus/workspace-ui/components/settings/skill-add/skill-add-flow.svelte')['SkillAddFlow']
beforeAll(async () => {
  Object.defineProperty(globalThis, '$state', { configurable: true, value: <T>(value: T) => value })
  ;({ SkillAddFlow } = await import('@solus/workspace-ui/components/settings/skill-add/skill-add-flow.svelte'))
})
afterAll(() => {
  if (previousState) Object.defineProperty(globalThis, '$state', previousState)
  else Reflect.deleteProperty(globalThis, '$state')
})

const skill = (name: string, repo = 'acme/private-skills'): RemoteSkill => ({ id: `${repo}@${name}`, name, repo, url: `https://github.com/${repo}` })
const view = (overrides: Partial<SkillAddView>): SkillAddView => ({
  phase: 'source', verb: 'Install', reading: false, source: null, failure: null, isEmpty: false, waitingForToken: false,
  progress: null, resultCount: 0, selected: [], rows: [], audience: 'studio-mini', ...overrides,
})
const token = `github_pat_${'A'.repeat(40)}`

describe('the add timeline', () => {
  test('a clone fills the connector with Git\'s percentage, and only then', () => {
    const [source] = skillAddSteps(view({ reading: true, source: 'acme/private-skills', progress: { operationId: 'a', phase: 'cloning', percent: 69, detail: 'Receiving objects' } }))
    expect(source).toEqual({ state: { number: 1, status: 'open', marker: 'spinner' }, copy: { title: 'Source', detail: 'Receiving objects 69%' }, progress: 69 })
    const [search] = skillAddSteps(view({ reading: true }))
    expect(search.progress).toBeUndefined()
    expect(search.copy.detail).toBe('Searching skills.sh…')
  })

  test('a refused clone marks Source failed and names the repository', () => {
    const [source, choose] = skillAddSteps(view({ source: 'acme/private-skills', failure: 'no-access' }))
    expect(source.state.marker).toBe('failed')
    expect(source.copy.detail).toBe('Could not clone acme/private-skills')
    expect(choose.state.status).toBe('next')
  })

  test('choosing counts the selection, and repositories for a skills.sh search', () => {
    const selected = [skill('a', 'vercel-labs/agent-skills'), skill('b', 'shadcn/ui')]
    const [source, choose, install] = skillAddSteps(view({ phase: 'choose', resultCount: 20, selected }))
    expect(source.copy.detail).toBe('skills.sh · 20 results')
    expect(choose.copy.detail).toBe('2 of 20 selected · 2 repositories')
    expect(install.copy).toEqual({ title: 'Install', detail: 'studio-mini' })
  })

  test('installing counts the skill now running; done says how many failed', () => {
    const [, , running] = skillAddSteps(view({ phase: 'install', source: 'o/r', resultCount: 4, rows: ['done', 'working'] }))
    expect(running.state.marker).toBe('spinner')
    expect(running.copy.detail).toBe('2 of 2 · studio-mini')
    const [, , mixed] = skillAddSteps(view({ phase: 'done', source: 'o/r', resultCount: 4, rows: ['done', 'failed'] }))
    expect(mixed.state.marker).toBe('warning')
    expect(mixed.copy.detail).toBe('1 installed · 1 failed')
    const [, , added] = skillAddSteps(view({ phase: 'done', verb: 'Add', audience: 'Your profile', source: 'o/r', resultCount: 4, rows: ['done'] }))
    expect(added.copy).toEqual({ title: 'Add', detail: '1 added · Your profile' })
  })

  test('a skill of the same name from another source is a clash; the same source is not', () => {
    const chosen = [skill('sql-style'), skill('deploy-checklist')]
    expect(nameConflicts(chosen, [{ name: 'sql-style', source: 'acme-labs/sql' }, { name: 'deploy-checklist', source: 'acme/private-skills' }]))
      .toEqual([{ skill: chosen[0], installedFrom: 'acme-labs/sql' }])
  })

  test('a failed row shows why; a working row shows the host\'s stage', () => {
    expect(skillRowDetail(skill('a'), 'failed', 'Install', 'GitHub refused the token.', null)).toBe('GitHub refused the token.')
    expect(skillRowDetail(skill('a'), 'working', 'Install', undefined, 'Installing for Codex…')).toBe('Installing for Codex…')
  })
})

describe('the add flow', () => {
  const api = (answer: SourceSkillsResult, seen: { token?: string }[] = []) => ({
    skillsSearch: async () => [],
    skillsFromSource: async (_source: string, _operationId?: string, githubToken?: string) => { seen.push({ token: githubToken }); return answer },
  })

  test('a token is sent only for a GitHub repository, and the install uses the token the results were read with', async () => {
    const flow = new SkillAddFlow()
    const seen: { token?: string }[] = []
    flow.setQuery('acme/private-skills')
    flow.openToken()
    flow.token = token
    await flow.read(api({ ok: true, source: 'acme/private-skills', kind: 'github', skills: [skill('a'), skill('b')] }, seen), { canReadSources: true })
    expect(seen).toEqual([{ token }])
    expect(flow.phase).toBe('choose')
    flow.toggle(flow.search.results[1]!, true)
    const installs: { name: string; token?: string }[] = []
    await flow.install(async (chosen, githubToken) => { installs.push({ name: chosen.name, token: githubToken }); return null })
    expect(installs).toEqual([{ name: 'b', token }])
    expect(flow.phase).toBe('done')
  })

  test('a website or a search never opens the token field, and leaving GitHub forgets the token', () => {
    const flow = new SkillAddFlow()
    flow.setQuery('acme/private-skills')
    flow.openToken()
    flow.token = token
    flow.setQuery('https://fframes.studio')
    expect(flow.tokenOpen).toBe(false)
    expect(flow.token).toBe('')
  })

  test('one failed install does not stop the others, and each row keeps its own result', async () => {
    const flow = new SkillAddFlow()
    flow.setQuery('o/r')
    await flow.read(api({ ok: true, source: 'o/r', kind: 'github', skills: [skill('a', 'o/r'), skill('b', 'o/r')] }), { canReadSources: true })
    for (const result of flow.search.results) flow.toggle(result, true)
    await flow.install(async (chosen) => chosen.name === 'a' ? 'The skills CLI failed.' : null)
    expect(flow.rowStates.get('o/r@a')).toBe('failed')
    expect(flow.rowErrors.get('o/r@a')).toBe('The skills CLI failed.')
    expect(flow.rowStates.get('o/r@b')).toBe('done')
  })

  test('reset leaves nothing behind, the token least of all', async () => {
    const flow = new SkillAddFlow()
    flow.setQuery('acme/private-skills')
    flow.openToken()
    flow.token = token
    await flow.read(api({ ok: true, source: 'acme/private-skills', kind: 'github', skills: [skill('a')] }), { canReadSources: true })
    flow.reset()
    expect({ query: flow.query, token: flow.token, tokenOpen: flow.tokenOpen, readWithToken: flow.readWithToken, phase: flow.phase })
      .toEqual({ query: '', token: '', tokenOpen: false, readWithToken: false, phase: 'source' })
  })
})
