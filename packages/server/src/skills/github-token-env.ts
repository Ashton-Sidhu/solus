import { isGithubToken } from '@solus/contracts/skill-types'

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
