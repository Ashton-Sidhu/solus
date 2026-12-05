export const GITHUB_CLI_REQUIRED_SCOPES = ['repo', 'read:org', 'gist'] as const

export const GITHUB_OAUTH_SCOPES = [...GITHUB_CLI_REQUIRED_SCOPES, 'project'] as const

export function parseGithubScopes(scope: string | undefined): string[] {
  return scope ? scope.split(/[,\s]+/).filter(Boolean) : []
}

export function hasGithubCliScopes(scopes: readonly string[] | undefined): boolean {
  return !!scopes && GITHUB_CLI_REQUIRED_SCOPES.every((scope) => scopes.includes(scope))
}
