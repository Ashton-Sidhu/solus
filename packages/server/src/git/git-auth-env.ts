import { currentIdentity } from '../connection-credentials/acting-scope'
import { sshConnectionOptions } from '../platform/ssh'

export interface GitCommandAuth {
  args: string[]
  env: NodeJS.ProcessEnv
}

const TOKEN_HELPER = `!f() { test "$1" = get && printf 'username=x-access-token\\npassword=%s\\n' "$SOLUS_GIT_TOKEN"; }; f`

export function gitCommandAuth(options: { isHttps: boolean; token: string | null }): GitCommandAuth {
  if (!currentIdentity('a git command').isHost) return { args: [], env: {} }
  if (!options.isHttps) return { args: [], env: { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: `ssh ${sshConnectionOptions().join(' ')}` } }
  if (!options.token) return { args: [], env: { GIT_TERMINAL_PROMPT: '0' } }
  return {
    args: ['-c', 'credential.helper=', '-c', `credential.helper=${TOKEN_HELPER}`],
    env: { GIT_TERMINAL_PROMPT: '0', SOLUS_GIT_TOKEN: options.token },
  }
}
