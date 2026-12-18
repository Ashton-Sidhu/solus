export const GITHUB_CLI_REQUIRED_SCOPES = ['repo', 'read:org', 'gist'] as const

export const GITHUB_OAUTH_SCOPES = [...GITHUB_CLI_REQUIRED_SCOPES, 'project'] as const

export function parseGithubScopes(scope: string | undefined): string[] {
  return scope ? scope.split(/[,\s]+/).filter(Boolean) : []
}

export function hasGithubCliScopes(scopes: readonly string[] | undefined): boolean {
  return !!scopes && GITHUB_CLI_REQUIRED_SCOPES.every((scope) => scopes.includes(scope))
}

export interface GithubAccountChoice {
  account?: string
  owners: Record<string, string>
  repositories: Record<string, string>
}

export const DEFAULT_GITHUB_ACCOUNT_CHOICE: GithubAccountChoice = { owners: {}, repositories: {} }

export function githubAccountsFor(choice: GithubAccountChoice, repository: string | null | undefined): string[] {
  const key = repository?.trim().toLowerCase()
  const owner = key?.split('/')[0]
  const chosen = [
    key?.includes('/') && Object.hasOwn(choice.repositories, key) ? choice.repositories[key] : undefined,
    owner && Object.hasOwn(choice.owners, owner) ? choice.owners[owner] : undefined,
    choice.account,
  ].filter((account): account is string => !!account)
  return [...new Set(chosen)]
}

export interface GithubAccountRule {
  kind: 'owners' | 'repositories'
  key: string
  login: string
}

export function githubAccountRuleTarget(text: string): Omit<GithubAccountRule, 'login'> | null {
  const key = text.trim().toLowerCase()
  if (/^[^/\s]+$/.test(key)) return { kind: 'owners', key }
  if (/^[^/\s]+\/[^/\s]+$/.test(key)) return { kind: 'repositories', key }
  return null
}

export function githubAccountRules(choice: GithubAccountChoice): GithubAccountRule[] {
  return [
    ...Object.entries(choice.owners).map(([key, login]) => ({ kind: 'owners' as const, key, login })),
    ...Object.entries(choice.repositories).map(([key, login]) => ({ kind: 'repositories' as const, key, login })),
  ].sort((a, b) => a.key.localeCompare(b.key))
}

export function withGithubAccountRule(choice: GithubAccountChoice, target: Omit<GithubAccountRule, 'login'>, login: string | null): GithubAccountChoice {
  const rules = { ...choice[target.kind] }
  if (login) rules[target.key] = login
  else delete rules[target.key]
  return { ...choice, [target.kind]: rules }
}
