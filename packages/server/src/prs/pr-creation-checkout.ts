import { realpath } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'
import { RpcAccessError } from '../admission/access-policy'
import type { Principal } from '../admission/principal'
import { assertPathInScope, pathScopeOf } from '../data/sessions/guest-path-scope'
import { folderStateOf, repositoriesInside } from '../files/codebase-members'
import { gitOutputPath, runAsync } from '../git/exec'
import { GitProcessError } from '../git/git-process'
import { isInsideRoot } from '../paths'

export async function resolvePullRequestCheckout(cwd: string, principal: Principal): Promise<string> {
  if (!isAbsolute(cwd)) throw new Error('Open a session in a project folder before creating a pull request.')
  assertPathInScope('gitRunAction', principal, cwd)
  const state = await folderStateOf(cwd)
  if (state !== 'missing') {
    const root = await realpath(cwd)
    const scope = pathScopeOf(principal)
    if (scope !== null && !isInsideRoot(await realpath(scope), root)) {
      throw new RpcAccessError('gitRunAction', principal.kind, 'The checkout must be inside the shared session folder.')
    }
    if (state === 'git') return cwd
    try {
      await runAsync('git', ['rev-parse', '--git-dir'], cwd, { env: { LC_ALL: 'C' } })
      return cwd
    } catch (error) {
      if (!(error instanceof GitProcessError) || !error.stderr.startsWith('fatal: not a git repository')) throw error
    }

    const candidates = await repositoriesInside(cwd, { includeWorktrees: true })
    const checkouts: string[] = []
    for (const candidate of candidates) {
      assertPathInScope('gitRunAction', principal, candidate)
      const path = await realpath(candidate).catch(() => null)
      if (path && path !== root && isInsideRoot(root, path) && await checkoutRoot(candidate) === path) {
        checkouts.push(candidate)
      }
    }
    if (checkouts.length === 1) return checkouts[0]!
    if (checkouts.length > 1) {
      const paths = checkouts.map((checkout) => JSON.stringify(relative(cwd, checkout))).join(', ')
      throw new Error(`This project folder has multiple Git checkouts (${paths}). Open one of these checkouts before creating a pull request.`)
    }
  }
  throw new Error('No Git repository was found in this project folder. Open the checkout you want to use before creating a pull request.')
}

async function checkoutRoot(cwd: string): Promise<string | null> {
  try {
    const output = await runAsync('git', ['rev-parse', '--show-toplevel'], cwd)
    return await realpath(gitOutputPath(cwd, output))
  } catch {
    return null
  }
}
