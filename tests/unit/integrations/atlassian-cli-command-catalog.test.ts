import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { admit, parseCommandCatalog } from '@solus/server/integrations/atlassian-cli/command-catalog'

/**
 * The rule that admits a call of the Atlassian CLI (docs/plans/atlassian-cli-server.md
 * §12.1). The fixture is lines of the real help index of `twg` 1.4.8, so the
 * rule is tested against what the CLI says about its own commands.
 */

const catalog = parseCommandCatalog(readFileSync(join(import.meta.dir, '../fixtures/atlassian-cli/help-index.jsonl'), 'utf8'))

function refusalOf(tool: 'read' | 'write', path: string[], args: string[] = []): string | null {
  const admission = admit(catalog, tool, path, args)
  return admission.ok ? null : admission.refusal
}

describe('the catalog', () => {
  test('a namespace is not a command', () => {
    // WHY: `twg jira` only prints help. A tool that ran it would look as if it worked.
    expect(catalog.find(['jira'])).toBeNull()
    expect(catalog.find(['jira', 'workitem'])).toBeNull()
    expect(catalog.find(['jira', 'workitem', 'get'])?.access).toBe('read')
  })

  test('an index with no command is an error, not an empty catalog', () => {
    // WHY: an empty catalog would refuse each call as "not a command" and hide that the CLI's output changed.
    expect(() => parseCommandCatalog('{"type":"meta"}\nnot json\n')).toThrow()
  })
})

describe('admit', () => {
  test('the read tool never runs a command that changes data', () => {
    expect(refusalOf('read', ['jira', 'workitem', 'get'], ['PROJ-1'])).toBeNull()
    expect(refusalOf('read', ['jira', 'workitem', 'create'], ['--summary', 'x'])).toContain('atlassian_write')
    expect(refusalOf('read', ['jira', 'workitem', 'delete'], ['PROJ-1'])).toContain('atlassian_write')
  })

  test('the write tool runs only commands that change data', () => {
    // WHY: the write tool asks the person first; a read through it would ask for nothing.
    expect(refusalOf('write', ['jira', 'workitem', 'create'], ['--summary', 'x'])).toBeNull()
    expect(refusalOf('write', ['jira', 'workitem', 'get'], ['PROJ-1'])).toContain('atlassian_read')
  })

  test('the sign-in and the CLI\'s own state are not reachable, whatever their access', () => {
    // `auth profile list` is a read command in the index; `login` and `env` are mutations.
    expect(refusalOf('read', ['auth', 'profile', 'list'])).toContain('Settings')
    expect(refusalOf('write', ['login'])).toContain('Settings')
    expect(refusalOf('write', ['env'], ['--export'])).toContain('Settings')
    expect(refusalOf('read', ['help'])).toContain('Settings')
  })

  test('an agent cannot pick the account or the output', () => {
    for (const option of ['--profile', '--user', '-u', '-o', '--output', '--output-file', '--mode']) {
      expect({ option, refused: refusalOf('read', ['jira', 'workitem', 'get'], ['PROJ-1', option, 'x']) !== null }).toEqual({ option, refused: true })
    }
  })

  test('an agent cannot name a file on the host', () => {
    // `confluence content update` lists --body-file and --header-image-file; the attachment download lists --output-path.
    expect(refusalOf('write', ['confluence', 'content', 'update'], ['--id', '1', '--body-file', '/etc/passwd'])).toContain('file on the host')
    expect(refusalOf('write', ['confluence', 'content', 'update'], ['--id', '1', '--header-image-file=/tmp/a.png'])).toContain('file on the host')
    expect(refusalOf('read', ['jira', 'workitem', 'attachment', 'download'], ['--attachment-id', '1', '--output-path', '/tmp/x'])).toContain('file on the host')
    // The same command with its content inline is admitted.
    expect(refusalOf('write', ['confluence', 'content', 'update'], ['--id', '1', '--body', '<p>x</p>', '--format', 'html'])).toBeNull()
  })

  test('a command that sends a file of the host is refused, though it names the file with no option', () => {
    // `loom video upload` takes the local path as a plain argument, which no option rule sees.
    expect(refusalOf('write', ['loom', 'video', 'upload'], ['/Users/ada/secret.mp4'])).toContain('file of the host')
  })

  test('an option the command lists is admitted in both forms, and a negative number is a value', () => {
    expect(refusalOf('read', ['jira', 'workitem', 'search'], ['login failures', '--limit', '20'])).toBeNull()
    expect(refusalOf('read', ['jira', 'workitem', 'search'], ['login failures', '--limit=20', '--select', 'data.issues.key'])).toBeNull()
    expect(refusalOf('read', ['jira', 'workitem', 'search'], ['-1'])).toBeNull()
    expect(refusalOf('read', ['jira', 'workitem', 'search'], ['x', '--'])).toContain('"--"')
  })

  test('a refusal of a wrong option names the options the command has', () => {
    // WHY: the agent corrects the call from the refusal, with no extra help call.
    const refusal = refusalOf('read', ['jira', 'workitem', 'search'], ['x', '--max', '5'])
    expect(refusal).toContain('no option --max')
    expect(refusal).toContain('--limit')
  })

  test('a path that is not a command names the commands near it', () => {
    const refusal = refusalOf('read', ['jira', 'workitem', 'fetch'], ['PROJ-1'])
    expect(refusal).toContain('twg jira workitem get')
    expect(refusal).toContain('atlassian_help')
  })
})
