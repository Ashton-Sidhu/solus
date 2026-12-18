import type { GithubAccountChoice } from '@solus/contracts/github-auth'

export const ACTIVE_GH_LOGIN = ''

export function githubLoginOptions(logins: readonly string[], choice: GithubAccountChoice): Array<{ value: string; label: string }> {
  const named = [choice.account, ...Object.values(choice.owners), ...Object.values(choice.repositories)].filter((login): login is string => !!login)
  return [...new Set([...logins, ...named])].map((login) => ({ value: login, label: logins.includes(login) ? login : `${login} (not signed in to gh)` }))
}
