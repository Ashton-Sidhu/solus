import { execFile as execFileCb } from 'child_process'
import { resolve as resolvePath } from 'path'
import { promisify } from 'util'
import { launchedProcess } from '../cli-env'
import { currentIdentity } from '../connection-credentials/acting-scope'
import { GitUnavailableError, isGitUsable } from './git-availability'
import { runGit, type GitPolicy, type GitRun } from './git-process'

const execFileAsync = promisify(execFileCb)

const DEFAULT_TIMEOUT = 60_000
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024
const GIT_DEFAULT_ENV: NodeJS.ProcessEnv = { GIT_OPTIONAL_LOCKS: '0' }
const GIT_DEFAULT_ARGS = ['-c', 'diff.relative=false'] as const

export interface GitExecOptions {
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  timeout?: number
  maxBuffer?: number
  input?: string
  raw?: boolean
}

const projectGit: GitPolicy = {
  name: 'project',
  args: GIT_DEFAULT_ARGS,
  keepsOutput: true,
  async launchOptions(args, env) {
    if (!isGitUsable()) throw new GitUnavailableError()
    return currentIdentity(`git ${args[0] ?? ''}`.trim()).launchOptions({ ...GIT_DEFAULT_ENV, ...env })
  },
  failureMessage: (failure, _args, commandLine) => `Command failed: ${commandLine}\n${failure.stderr}`,
}

function projectRun(cwd: string, opts: GitExecOptions): GitRun {
  return { cwd, env: opts.env, input: opts.input, signal: opts.signal, timeout: opts.timeout ?? DEFAULT_TIMEOUT, outputLimit: opts.maxBuffer ?? DEFAULT_MAX_BUFFER }
}

export function runGitBytes(args: string[], cwd: string, opts: GitExecOptions = {}): Promise<Buffer> {
  return runGit(projectGit, args, projectRun(cwd, opts))
}

export async function runAsync(bin: string, args: string[], cwd: string, opts: GitExecOptions = {}): Promise<string> {
  let stdout: string
  if (bin === 'git') stdout = (await runGitBytes(args, cwd, opts)).toString('utf8')
  else {
    const run = launchedProcess(await currentIdentity(`${bin} ${args[0] ?? ''}`.trim()).launchOptions(opts.env), bin, args)
    stdout = (await execFileAsync(run.file, run.args, {
      cwd,
      encoding: 'utf-8',
      timeout: opts.timeout ?? DEFAULT_TIMEOUT,
      maxBuffer: opts.maxBuffer ?? DEFAULT_MAX_BUFFER,
      env: run.env,
      signal: opts.signal,
    })).stdout
  }
  return opts.raw ? stdout : stdout.trim()
}

export async function runStreamed(
  args: string[],
  cwd: string,
  opts: GitExecOptions & { onStderrLine: (line: string) => void },
): Promise<string> {
  const stdout = (await runGit(projectGit, args, { ...projectRun(cwd, opts), onDiagnosticLine: opts.onStderrLine })).toString('utf8')
  return opts.raw ? stdout : stdout.trim()
}

export function gitOutputPath(cwd: string, output: string): string {
  return resolvePath(cwd, output.trim())
}

export function gitIsAncestor(cwd: string, ancestor: string, descendant: string): Promise<boolean> {
  return runAsync('git', ['merge-base', '--is-ancestor', ancestor, descendant], cwd).then(() => true, () => false)
}

export function gitCommitExists(cwd: string, revision: string): Promise<boolean> {
  return runAsync('git', ['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], cwd)
    .then(() => true, () => false)
}
