const VERBS = new Set([
  'add', 'analyze', 'append', 'apply', 'audit', 'back', 'benchmark', 'boot', 'build', 'bump',
  'call', 'capture', 'check', 'clean', 'clear', 'clone', 'collect', 'commit', 'compare', 'compile',
  'confirm', 'copy', 'count', 'create', 'curl', 'delete', 'deploy', 'describe', 'detect', 'diff',
  'download', 'drop', 'dump', 'edit', 'ensure', 'execute', 'explore', 'export', 'extract', 'fetch',
  'find', 'fix', 'follow', 'format', 'gather', 'generate', 'get', 'grep', 'identify', 'import',
  'inspect', 'install', 'investigate', 'kill', 'launch', 'link', 'lint', 'list', 'load', 'locate',
  'look', 'make', 'measure', 'merge', 'migrate', 'monitor', 'move', 'open', 'parse', 'ping', 'poll',
  'prepare', 'preview', 'print', 'probe', 'profile', 'prune', 'publish', 'pull', 'push', 'query',
  'read', 'rebase', 'rebuild', 'record', 'regenerate', 'reinstall', 'remove', 'rename', 'render',
  'replace', 'reproduce', 'rerun', 'reset', 'resolve', 'restart', 'retry', 'review', 'run', 'scan',
  'search', 'seed', 'send', 'serve', 'set', 'show', 'sleep', 'start', 'stop', 'study', 'summarize',
  'switch', 'sync', 'tail', 'take', 'test', 'trace', 'trigger', 'typecheck', 'uninstall', 'unlink',
  'update', 'upgrade', 'upload', 'use', 'validate', 'verify', 'view', 'wait', 'watch', 'write',
])

const DOUBLES_FINAL_CONSONANT = new Set(['commit', 'drop', 'get', 'grep', 'rerun', 'run', 'set', 'stop'])

function participle(verb: string): string {
  if (DOUBLES_FINAL_CONSONANT.has(verb)) return `${verb}${verb.at(-1)}ing`
  if (verb.endsWith('ie')) return `${verb.slice(0, -2)}ying`
  if (verb.endsWith('e') && !/[eoy]e$/.test(verb)) return `${verb.slice(0, -1)}ing`
  return `${verb}ing`
}

function splitIntent(intent: string): { verb: string; rest: string } | null {
  const text = intent.trim().replace(/\.$/, '')
  const match = /^([A-Za-z]+)(.*)$/s.exec(text)
  if (!match) return null
  const verb = match[1].toLowerCase()
  return VERBS.has(verb) ? { verb, rest: match[2] } : null
}

export function intentInProgress(intent: string): string | null {
  const parts = splitIntent(intent)
  if (!parts) return null
  const verb = participle(parts.verb)
  return `${verb.charAt(0).toUpperCase()}${verb.slice(1)}${parts.rest}`
}

export function intentAsPurpose(intent: string): string | null {
  const parts = splitIntent(intent)
  return parts ? `to ${parts.verb}${parts.rest}` : null
}
