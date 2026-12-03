import { runAsync } from './exec'
import { GitProcessError } from './git-process'

function readConfig(cwd: string, key: string): Promise<string> {
  return runAsync('git', ['config', '--get', key], cwd).catch((error) => {
    if (error instanceof GitProcessError && error.code === 1) return ''
    throw error
  })
}

/** Find a published tip using the local remote-tracking refs. Branch deletion
 * can remove its pushRemote config, so check all remotes. */
export async function findPublishedWorktreeRef(cwd: string, branch: string): Promise<string | null> {
  const [remoteList, branchPushRemote, defaultPushRemote] = await Promise.all([
    runAsync('git', ['remote'], cwd),
    readConfig(cwd, `branch.${branch}.pushRemote`),
    readConfig(cwd, 'remote.pushDefault'),
  ])
  const remotes = new Set(remoteList.split('\n').filter(Boolean).sort())
  const candidates = new Set<string>()
  for (const remote of [branchPushRemote || defaultPushRemote, 'origin', ...remotes]) {
    if (!remotes.delete(remote)) continue
    const prefix = `refs/remotes/${remote}/`
    candidates.add(prefix + branch)
    // A remote-qualified local name can be published without that remote's prefix.
    if (branch.startsWith(`${remote}/`)) candidates.add(prefix + branch.slice(remote.length + 1))
  }
  if (!candidates.size) return null

  const output = await runAsync('git', ['for-each-ref', '--format=%(refname)%09%(objectname)%09%(objecttype)%09%(symref)', ...candidates], cwd)
  const commitsByRef = new Map<string, string>()
  for (const line of output.split('\n')) {
    const [ref, commit, type, symbolicTarget] = line.split('\t')
    if (ref && commit && type === 'commit' && !symbolicTarget && candidates.has(ref)) commitsByRef.set(ref, commit)
  }
  if (!commitsByRef.size) return null

  // Drop tips already contained in another tip before applying remote and name priority.
  const commits = [...new Set(commitsByRef.values())]
  const independent = commits.length === 1 ? commits : (await runAsync('git', ['merge-base', '--independent', ...commits], cwd)).split('\n')
  const tips = new Set(independent)
  for (const ref of candidates) {
    const commit = commitsByRef.get(ref)
    if (commit && tips.has(commit)) return ref
  }
  return null
}
