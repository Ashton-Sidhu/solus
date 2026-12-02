import { isGithubToken } from '@solus/contracts/skill-types'

/**
 * The environment that lets Git, and the skills CLI that runs Git, read a
 * private GitHub repository with a token a person gave for one call. The token
 * goes in an HTTP header that Git sends to github.com only; it is never in a
 * URL, an argument, or a log, so an error message cannot show it. `GH_TOKEN`
 * and `GITHUB_TOKEN` are for a CLI that asks GitHub's API itself.
 * Null when the text is not a GitHub token, so a caller never sends it on.
 */
export function githubTokenEnv(token: string | undefined): NodeJS.ProcessEnv | null {
  if (!token || !isGithubToken(token)) return null
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    GH_TOKEN: token,
    GITHUB_TOKEN: token,
  }
}
