import { afterEach, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSkillSource, skillAddArgs } from '@solus/contracts/skill-types'
import { findSkills, frontmatterOf, listSourceSkills } from '@solus/server/skills/source-skills'
import { actAsHostForTests } from '@solus/server/execution/seats/acting-identity'

actAsHostForTests()

/**
 * A person adds skills from a source the skills CLI reads: a GitHub repository
 * or a website (docs/skills.md). What they paste must reach the CLI as one
 * source and one skill, never as an option or a local path, and the listed
 * skills must be the ones the CLI installs from that source.
 */

const roots: string[] = []
const realFetch = globalThis.fetch
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  globalThis.fetch = realFetch
})

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'skill-sources-'))
  roots.push(root)
  return root
}

function writeSkill(root: string, folder: string, frontmatter: string): void {
  mkdirSync(join(root, folder), { recursive: true })
  writeFileSync(join(root, folder, 'SKILL.md'), `---\n${frontmatter}\n---\n\nBody.\n`)
}

test('reads each form a person pastes for a GitHub repository', () => {
  const repo = { kind: 'github', owner: 'vercel-labs', repo: 'agent-skills' }
  expect(parseSkillSource('vercel-labs/agent-skills')).toEqual(repo)
  expect(parseSkillSource('https://github.com/vercel-labs/agent-skills')).toEqual(repo)
  expect(parseSkillSource('github.com/vercel-labs/agent-skills.git/')).toEqual(repo)
  expect(parseSkillSource('npx skills add vercel-labs/agent-skills')).toEqual(repo)
  expect(parseSkillSource('$ npx -y skills add https://github.com/vercel-labs/agent-skills --skill x')).toEqual(repo)
})

test('reads a website the way `npx skills add https://<host>` does', () => {
  expect(parseSkillSource('https://fframes.studio')).toEqual({ kind: 'website', host: 'fframes.studio' })
  expect(parseSkillSource('npx skills add https://fframes.studio/')).toEqual({ kind: 'website', host: 'fframes.studio' })
})

test('leaves a search term, a branch URL, and an address on the host network alone', () => {
  expect(parseSkillSource('react')).toBeNull()
  expect(parseSkillSource('react.js')).toBeNull()
  expect(parseSkillSource('https://github.com/o/r/tree/dev/skills')).toBeNull()
  expect(parseSkillSource('http://fframes.studio')).toBeNull()
  expect(parseSkillSource('https://localhost')).toBeNull()
  expect(parseSkillSource('https://169.254.169.254')).toBeNull()
  expect(parseSkillSource('https://user:pass@example.com')).toBeNull()
})

test('turns every id into one source and one skill for the CLI', () => {
  // The CLI reads `<host>@<skill>` as a Git address, so a website goes as its URL with -s.
  expect(skillAddArgs('vercel-labs/agent-skills@deploy-to-vercel')).toEqual(['vercel-labs/agent-skills', '-s', 'deploy-to-vercel'])
  expect(skillAddArgs('fframes.studio@fframes-video')).toEqual(['https://fframes.studio', '-s', 'fframes-video'])
  expect(skillAddArgs('--global@x')).toBeNull()
  expect(skillAddArgs('/etc/passwd@x')).toBeNull()
  expect(skillAddArgs('owner/repo@-s')).toBeNull()
  expect(skillAddArgs('owner/repo')).toBeNull()
})

test('a SKILL.md at the root is the repository\'s one skill', async () => {
  const root = tempDir()
  writeSkill(root, '', 'name: solo\ndescription: The only one.')
  writeSkill(root, 'skills/other', 'name: other')
  const skills = await findSkills(root, 'o/solo-repo')
  expect(skills.map((skill) => skill.id)).toEqual(['o/solo-repo@solo'])
})

test('lists each skill folder once, by its front matter name', async () => {
  const root = tempDir()
  writeSkill(root, 'skills/b-folder', 'name: beta\ndescription: >\n  Folded\n  text.')
  writeSkill(root, 'skills/alpha', 'description: "No name, so the folder names it."')
  writeSkill(root, 'tools/beta', 'name: beta')
  writeSkill(root, 'node_modules/pkg', 'name: ignored')
  writeSkill(root, 'skills/bad', 'name: ../escape')
  const skills = await findSkills(root, 'o/r')
  expect(skills.map((skill) => [skill.id, skill.description])).toEqual([
    ['o/r@alpha', 'No name, so the folder names it.'],
    ['o/r@beta', 'Folded text.'],
  ])
})

test('front matter reads quoted and block values', () => {
  expect(frontmatterOf('---\nname: \'x\'\ndescription: |\n  one\n  two\nother: y\n---')).toEqual({ name: 'x', description: 'one two' })
  expect(frontmatterOf('no front matter')).toEqual({ name: null, description: null })
})

test('clones a repository and reports Git progress before it reads the skills', async () => {
  const origin = tempDir()
  writeSkill(origin, 'skills/one', 'name: one')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: origin, stdio: 'ignore' })
  git('init', '-q'); git('add', '.'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'skills')
  // The clone address is GitHub's; point it at the local repository for this test only.
  process.env.GIT_CONFIG_COUNT = '1'
  process.env.GIT_CONFIG_KEY_0 = `url.file://${origin}.insteadOf`
  process.env.GIT_CONFIG_VALUE_0 = 'https://github.com/o/r.git'
  try {
    const phases: string[] = []
    const result = await listSourceSkills('https://github.com/o/r', (event) => { phases.push(event.phase) })
    expect(result).toEqual({ ok: true, source: 'o/r', kind: 'github', skills: [{ id: 'o/r@one', name: 'one', repo: 'o/r', url: 'https://github.com/o/r/tree/HEAD/skills/one' }] })
    expect(phases[0]).toBe('cloning')
    expect(phases.at(-1)).toBe('reading')
  } finally {
    delete process.env.GIT_CONFIG_COUNT
    delete process.env.GIT_CONFIG_KEY_0
    delete process.env.GIT_CONFIG_VALUE_0
  }
})

test('a repository that cannot be cloned answers why, not an empty list', async () => {
  process.env.GIT_CONFIG_COUNT = '1'
  process.env.GIT_CONFIG_KEY_0 = `url.file://${join(tempDir(), 'missing')}.insteadOf`
  process.env.GIT_CONFIG_VALUE_0 = 'https://github.com/o/gone.git'
  try {
    const result = await listSourceSkills('o/gone')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('github.com/o/gone')
  } finally {
    delete process.env.GIT_CONFIG_COUNT
    delete process.env.GIT_CONFIG_KEY_0
    delete process.env.GIT_CONFIG_VALUE_0
  }
})

test('reads a website\'s skills from its well-known index, the current path first', async () => {
  const asked: string[] = []
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input)
    asked.push(url)
    if (url.endsWith('/.well-known/agent-skills/index.json')) {
      const response = new Response(JSON.stringify({ skills: [{ name: 'fframes-video', description: 'Make  videos.', files: ['SKILL.md'] }, { name: '../bad' }] }))
      Object.defineProperty(response, 'url', { value: url })
      return response
    }
    return new Response('', { status: 404 })
  }) as typeof fetch
  const result = await listSourceSkills('npx skills add https://fframes.studio')
  expect(asked).toEqual(['https://fframes.studio/.well-known/agent-skills/index.json'])
  expect(result).toEqual({
    ok: true, source: 'fframes.studio', kind: 'website',
    skills: [{ id: 'fframes.studio@fframes-video', name: 'fframes-video', repo: 'fframes.studio', url: 'https://fframes.studio', description: 'Make videos.' }],
  })
})

test('a website with no index answers why', async () => {
  globalThis.fetch = (async () => new Response('', { status: 404 })) as unknown as typeof fetch
  const result = await listSourceSkills('https://example.com')
  expect(result).toEqual({ ok: false, reason: 'unreachable', error: 'Could not read skills from example.com. The site must publish them at /.well-known/agent-skills/index.json.' })
})

test('a token reaches Git only as a header for github.com, never in the command line', async () => {
  const { githubTokenEnv } = await import('@solus/server/skills/github-token-env')
  const token = `github_pat_${'A'.repeat(40)}`
  const env = githubTokenEnv(token)!
  expect(env.GIT_CONFIG_KEY_0).toBe('http.https://github.com/.extraheader')
  expect(Buffer.from(env.GIT_CONFIG_VALUE_0!.replace('AUTHORIZATION: basic ', ''), 'base64').toString()).toBe(`x-access-token:${token}`)
  // Text that is not a token is never sent on, so a pasted password or URL stays on the client.
  expect(githubTokenEnv('hunter2')).toBeNull()
  expect(githubTokenEnv('https://github.com/o/r')).toBeNull()
})

test('a host that cannot reach GitHub is not told to add a token', async () => {
  process.env.GIT_CONFIG_COUNT = '1'
  process.env.GIT_CONFIG_KEY_0 = 'url.https://127.0.0.1:9/refused.insteadOf'
  process.env.GIT_CONFIG_VALUE_0 = 'https://github.com/o/private.git'
  try {
    const result = await listSourceSkills('o/private')
    expect(result.ok).toBe(false)
    // Port 9 refuses the connection, so this is the host that cannot reach GitHub, not a refusal.
    if (!result.ok) expect(result.reason).toBe('unreachable')
  } finally {
    delete process.env.GIT_CONFIG_COUNT
    delete process.env.GIT_CONFIG_KEY_0
    delete process.env.GIT_CONFIG_VALUE_0
  }
})

test('text that is not a token is refused before any clone', async () => {
  const result = await listSourceSkills('o/private', () => {}, 'not-a-token')
  expect(result).toEqual({ ok: false, reason: 'no-access', error: 'That is not a GitHub token. Paste a token that starts with github_pat_ or ghp_.' })
})

test('a clone that GitHub refuses says it needs access, so the client offers a token', async () => {
  // GitHub answers a private repository the host cannot read with 401, as this server does.
  const server = Bun.serve({ port: 0, fetch: () => new Response('', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="GitHub"' } }) })
  process.env.GIT_CONFIG_COUNT = '1'
  process.env.GIT_CONFIG_KEY_0 = `url.http://127.0.0.1:${server.port}/private.insteadOf`
  process.env.GIT_CONFIG_VALUE_0 = 'https://github.com/o/private.git'
  try {
    const result = await listSourceSkills('o/private')
    expect(result).toEqual({ ok: false, reason: 'no-access', error: 'This host cannot read o/private. If the repository is private, give it a GitHub token.' })
  } finally {
    server.stop(true)
    delete process.env.GIT_CONFIG_COUNT
    delete process.env.GIT_CONFIG_KEY_0
    delete process.env.GIT_CONFIG_VALUE_0
  }
})
