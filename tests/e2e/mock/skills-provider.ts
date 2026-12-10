import type { AgentId, RemoteSkill, SkillInstallResult } from '@solus/contracts/types'

const MOCK_SKILLS: RemoteSkill[] = [
  {
    id: 'mock-org/agent-skills@mock-react-best-practices',
    name: 'mock-react-best-practices',
    repo: 'mock-org/agent-skills',
    installs: '12.3K',
    url: 'https://skills.sh/mock-org/agent-skills/mock-react-best-practices',
  },
  {
    id: 'mock-org/agent-skills@mock-testing',
    name: 'mock-testing',
    repo: 'mock-org/agent-skills',
    installs: '4.5K',
    url: 'https://skills.sh/mock-org/agent-skills/mock-testing',
  },
  {
    id: 'mock-org/other-skills@mock-testing',
    name: 'mock-testing',
    repo: 'mock-org/other-skills',
    installs: '1.2K',
    url: 'https://skills.sh/mock-org/other-skills/mock-testing',
  },
]

export async function searchSkills(query: string): Promise<RemoteSkill[]> {
  const q = query.trim().toLowerCase()
  if (!q) return []
  return MOCK_SKILLS.filter((s) => s.name.includes(q) || s.repo.includes(q))
}

export async function popularSkills(): Promise<RemoteSkill[]> {
  return MOCK_SKILLS
}

export async function previewSkill(id: string): Promise<import('@solus/contracts/skill-types').SkillPreviewResult> {
  const name = id.slice(id.lastIndexOf('@') + 1)
  return { ok: true, preview: { markdown: `# ${name}\n\nThe ${name} skill.`, compatibility: null, baseUrl: 'https://github.com/mock-org/agent-skills/blob/HEAD/' } }
}

const installedIds = new Set<string>()

export async function installSkill(id: string, agents: AgentId[]): Promise<SkillInstallResult> {
  const { skillAddArgs } = await import('@solus/contracts/skill-types')
  const valid = skillAddArgs(id) !== null
  if (valid) installedIds.add(id)
  return valid
    ? { ok: true, agents }
    : { ok: false, agents, error: `Invalid skill id: ${id}` }
}

export async function listInstalledSkills(): Promise<import('@solus/contracts/skill-types').SkillListResult> {
  return { ok: true, skills: MOCK_SKILLS.filter((skill) => installedIds.has(skill.id)).map((skill) => ({
    name: skill.name, path: `/test/skills/${skill.name}`, source: skill.repo, agents: ['Claude Code', 'Codex'],
  })) }
}

export async function readInstalledSkill(path: string): Promise<import('@solus/contracts/skill-types').SkillPreviewResult> {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return { ok: true, preview: { markdown: `# ${name}\n\nThe ${name} skill.`, compatibility: null, baseUrl: null } }
}

export async function removeSkill(name: string): Promise<import('@solus/contracts/skill-types').SkillRemoveResult> {
  for (const skill of MOCK_SKILLS) {
    if (skill.name === name) installedIds.delete(skill.id)
  }
  return { ok: true }
}

export async function listSourceSkills(input: string, onProgress: (event: Omit<import('@solus/contracts/skill-types').SkillProgressEvent, 'operationId'>) => void = () => {}, githubToken?: string): Promise<import('@solus/contracts/skill-types').SourceSkillsResult> {
  const { parseSkillSource, skillSourceName } = await import('@solus/contracts/skill-types')
  const parsed = parseSkillSource(input)
  if (!parsed) return { ok: false, error: 'Use a GitHub repository (owner/repo or its URL), or an https:// website that publishes skills.' }
  const source = skillSourceName(parsed)
  if (source === 'mock-org/private-skills' && !githubToken) return { ok: false, reason: 'no-access', error: `This host cannot read ${source}. If the repository is private, give it a GitHub token.` }
  if (source !== 'mock-org/agent-skills' && source !== 'mock-org/private-skills') return { ok: false, reason: 'unreachable', error: `Could not clone github.com/${source}. Check the name, and that this host can reach GitHub.` }
  for (const percent of [0, 50, 100]) onProgress({ phase: 'cloning', percent, detail: 'Receiving objects' })
  onProgress({ phase: 'reading' })
  return { ok: true, source, kind: parsed.kind, skills: MOCK_SKILLS.filter((skill) => skill.repo === 'mock-org/agent-skills').map((skill) => ({ ...skill, id: `${source}@${skill.name}`, repo: source, installs: undefined, url: `https://github.com/${source}`, description: `The ${skill.name} skill.` })) }
}
