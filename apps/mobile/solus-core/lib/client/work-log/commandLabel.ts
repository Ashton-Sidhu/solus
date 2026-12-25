const MAX_COMMAND_SEGMENTS = 64

const SHELL_PROGRAMS = new Set(['sh', 'bash', 'zsh', 'dash', 'ash', 'ksh', 'fish'])

const WINDOWS_SHELL_PROGRAMS = new Set([
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
])

const SHELL_OPTIONS_WITH_VALUE = new Set(['-o', '-O', '--rcfile', '--init-file'])

const SHELL_OPTION_BUNDLE_WITH_VALUE = /^[-+][a-zA-Z]*[oO]$/

const POWERSHELL_PARAMETERS: ReadonlyArray<readonly [string, string, ...string[]]> = [
  ['command', 'c'],
  ['configurationname', 'config'],
  ['encodedcommand', 'e', 'ec'],
  ['executionpolicy', 'ex', 'ep'],
  ['file', 'f'],
  ['inputformat', 'inp', 'if'],
  ['mta', 'mta'],
  ['nologo', 'nol'],
  ['noninteractive', 'noni'],
  ['noprofile', 'nop'],
  ['outputformat', 'o', 'of'],
  ['sta', 'sta'],
  ['version', 'v'],
  ['windowstyle', 'w'],
  ['workingdirectory', 'wo', 'wd'],
]

const POWERSHELL_FLAGS = new Set(['mta', 'nologo', 'noninteractive', 'noprofile', 'sta'])

const POWERSHELL_OPTIONS_WITH_VALUE = new Set([
  'configurationname',
  'executionpolicy',
  'inputformat',
  'outputformat',
  'version',
  'windowstyle',
  'workingdirectory',
])

function isPwshVersion(shell: string, parameter: string | null): boolean {
  return parameter === 'version' && shell.startsWith('pwsh')
}

function powerShellParameter(token: string): string | null {
  if (!token.startsWith('-')) return null
  const key = token.slice(1).toLowerCase()
  for (const [name, shortest, ...aliases] of POWERSHELL_PARAMETERS) {
    if (aliases.includes(key)) return name
    if (key.length >= shortest.length && name.startsWith(key)) return name
  }
  return null
}

function shellCommandArgumentIndex(
  shell: string,
  tokens: ReadonlyArray<string>,
  start: number,
): number | null {
  let commandMode = false
  for (let index = start; index < tokens.length; index += 1) {
    const option = tokens[index]!
    if (option === '--' || option === '-') return commandMode ? index + 1 : null
    if (!/^[-+]/.test(option)) return commandMode ? index : null
    const attachesName = shell === 'zsh' || shell === 'ksh'
    const takesValue = attachesName
      ? /^[-+][a-zA-Z]+$/.test(option) && option.indexOf('o') === option.length - 1
      : SHELL_OPTION_BUNDLE_WITH_VALUE.test(option)
    const flags = attachesName ? option.split('o', 1)[0]! : option
    const hasShortCommand = (
      shell === 'zsh' ? /^[-+][a-zA-Z]*c[a-zA-Z]*$/ : /^-[a-zA-Z]*c[a-zA-Z]*$/
    ).test(flags)
    if (shell === 'zsh' && /^[-+][a-zA-Z]*b[a-zA-Z]*$/.test(flags)) {
      return commandMode || hasShortCommand ? index + 1 + Number(takesValue) : null
    }
    if (hasShortCommand && shell !== 'fish') {
      index += attachesName ? Number(takesValue) : (flags.match(/[oO]/g)?.length ?? 0)
      commandMode = true
      continue
    }
    if (SHELL_OPTIONS_WITH_VALUE.has(option) || takesValue) {
      index += 1
      continue
    }
    if (option === '--command' || hasShortCommand) {
      return index + (shell !== 'fish' && tokens[index + 1] === '--' ? 2 : 1)
    }
  }
  return commandMode ? tokens.length : null
}

const ANSI_C_ESCAPES: Record<string, string> = {
  a: '\u0007',
  b: '\b',
  e: '\u001b',
  E: '\u001b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
  '\\': '\\',
  "'": "'",
  '"': '"',
  '?': '?',
}

type ShellQuote = '"' | "'" | "$'"

const REDIRECTION_TOKEN_PREFIX = /^(?:(?:\d+|\*|\{[A-Za-z_][A-Za-z0-9_]*\})?[<>]*|&>?)$/u

function tokenizeShellCommand(command: string): string[] | null {
  const input = command.trim()
  const tokens: string[] = []
  let current = ''
  let quote: ShellQuote | null = null
  let escaping = false
  let inBackticks = false
  let substitutionDepth = 0
  let parameterExpansionDepth = 0
  let tokenStarted = false
  let tokenHasQuotes = false

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]!
    if (escaping) {
      current += character
      escaping = false
      tokenStarted = true
      tokenHasQuotes = true
      continue
    }
    if (character === '\\' && quote === "$'") {
      const byte = /^(?:x([\dA-Fa-f]{1,2})|([0-7]{1,3}))/u.exec(input.slice(index + 1, index + 4))
      if (byte) {
        current += String.fromCharCode(
          Number.parseInt(byte[1] ?? byte[2]!, byte[1] ? 16 : 8) & 0xff,
        )
        index += byte[0].length
        continue
      }
      const nextCharacter = input[index + 1]
      if (nextCharacter === undefined) return null
      current += ANSI_C_ESCAPES[nextCharacter] ?? `\\${nextCharacter}`
      index += 1
      continue
    }
    if (character === '\\' && quote !== "'") {
      const nextCharacter = input[index + 1]
      const isWindowsPath = quote === null && /^(?:[A-Za-z]:|\.{1,2})(?:\\[^\s]*)?$/u.test(current)
      if (
        (quote === '"' || isWindowsPath) &&
        nextCharacter !== undefined &&
        nextCharacter !== '"' &&
        nextCharacter !== '\\' &&
        nextCharacter !== '$' &&
        nextCharacter !== '`' &&
        nextCharacter !== '\n'
      ) {
        current += character
        tokenStarted = true
        continue
      }
      escaping = true
      tokenStarted = true
      continue
    }
    if (inBackticks) {
      current += character
      if (character === '`') inBackticks = false
      tokenStarted = true
      continue
    }
    if (quote !== null) {
      if (character === (quote === "$'" ? "'" : quote)) {
        quote = null
      } else {
        current += character
      }
      tokenStarted = true
      continue
    }
    if (character === '`') {
      current += character
      inBackticks = true
      tokenStarted = true
      continue
    }
    if (character === '$' && input[index + 1] === '{') {
      current += '${'
      parameterExpansionDepth += 1
      tokenStarted = true
      index += 1
      continue
    }
    if (character === '{' && parameterExpansionDepth > 0) {
      current += character
      parameterExpansionDepth += 1
      tokenStarted = true
      continue
    }
    if (character === '}' && parameterExpansionDepth > 0) {
      current += character
      parameterExpansionDepth -= 1
      tokenStarted = true
      continue
    }
    if (character === '$' && input[index + 1] === '(') {
      current += '$('
      substitutionDepth += 1
      tokenStarted = true
      index += 1
      continue
    }
    if (character === '(') {
      current += character
      substitutionDepth += 1
      tokenStarted = true
      continue
    }
    if (character === ')' && substitutionDepth > 0) {
      current += character
      substitutionDepth -= 1
      tokenStarted = true
      continue
    }
    if (character === '$' && input[index + 1] === '$') {
      current += '$$'
      tokenStarted = true
      index += 1
      continue
    }
    if (character === '$' && (input[index + 1] === "'" || input[index + 1] === '"')) {
      quote = input[index + 1] === "'" ? "$'" : '"'
      tokenStarted = true
      tokenHasQuotes = true
      index += 1
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      tokenStarted = true
      tokenHasQuotes = true
      continue
    }
    if (
      substitutionDepth === 0 &&
      parameterExpansionDepth === 0 &&
      tokenStarted &&
      (((character === '<' || character === '>') &&
        (tokenHasQuotes || !REDIRECTION_TOKEN_PREFIX.test(current))) ||
        (character === '&' && input[index + 1] === '>'))
    ) {
      tokens.push(current)
      current = ''
      tokenHasQuotes = false
    }
    if (/\s/u.test(character)) {
      if (substitutionDepth > 0 || parameterExpansionDepth > 0) {
        current += character
        tokenStarted = true
        continue
      }
      if (tokenStarted) {
        tokens.push(current)
        current = ''
        tokenStarted = false
        tokenHasQuotes = false
      }
      continue
    }
    current += character
    tokenStarted = true
  }

  if (
    quote !== null ||
    escaping ||
    inBackticks ||
    substitutionDepth > 0 ||
    parameterExpansionDepth > 0
  ) {
    return null
  }
  if (tokenStarted) tokens.push(current)
  return tokens
}

type ShellCommandSplit = {
  readonly firstCommand: string
  readonly remainingCommand: string | null
}

type Heredoc = {
  readonly delimiter: string
  readonly stripTabs: boolean
}

type ShellSeparator = {
  readonly index: number
  readonly length: number
}

type ShellCommentRange = {
  readonly start: number
  readonly end: number
}

function commandWithoutShellComments(
  command: string,
  end: number,
  comments: ReadonlyArray<ShellCommentRange>,
): string {
  let result = ''
  let cursor = 0
  for (const comment of comments) {
    if (comment.start >= end) break
    result += command.slice(cursor, comment.start)
    cursor = Math.min(comment.end, end)
  }
  return result + command.slice(cursor, end)
}

function readHeredocDelimiter(
  command: string,
  start: number,
  stripTabs: boolean,
): { readonly heredoc: Heredoc; readonly end: number } | null {
  let index = start
  while (command[index] === ' ' || command[index] === '\t') index += 1

  const wordStart = index
  let delimiter = ''
  let quote: '"' | "'" | null = null
  let escaping = false
  for (; index < command.length; index += 1) {
    const character = command[index]!
    if (escaping) {
      delimiter += character
      escaping = false
      continue
    }
    if (character === '\\' && quote !== "'") {
      escaping = true
      continue
    }
    if (quote !== null) {
      if (character === quote) quote = null
      else delimiter += character
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      continue
    }
    if (/\s/u.test(character) || ';&|<>()'.includes(character)) break
    delimiter += character
  }

  if (index === wordStart || quote !== null || escaping) return null
  return { heredoc: { delimiter, stripTabs }, end: index }
}

function commandAfterHeredocs(
  command: string,
  start: number,
  heredocs: ReadonlyArray<Heredoc>,
): string | null {
  let cursor = start
  for (const heredoc of heredocs) {
    let foundDelimiter = false
    while (cursor <= command.length) {
      const newlineIndex = command.indexOf('\n', cursor)
      const lineEnd = newlineIndex === -1 ? command.length : newlineIndex
      const line = command.slice(cursor, lineEnd).replace(/\r$/u, '')
      const comparableLine = heredoc.stripTabs ? line.replace(/^\t+/u, '') : line
      cursor = newlineIndex === -1 ? command.length : newlineIndex + 1
      if (comparableLine === heredoc.delimiter) {
        foundDelimiter = true
        break
      }
      if (newlineIndex === -1) break
    }
    if (!foundDelimiter) return null
  }

  return command.slice(cursor).trim() || null
}

function splitFirstShellCommand(command: string): ShellCommandSplit {
  let quote: ShellQuote | null = null
  let powerShellHereStringQuote: '"' | "'" | null = null
  let escaping = false
  let inBackticks = false
  let inComment = false
  let substitutionDepth = 0
  let parameterExpansionDepth = 0
  const heredocs: Heredoc[] = []
  const comments: ShellCommentRange[] = []
  let commentStart = 0
  let separatorBeforeHeredocs: ShellSeparator | null = null

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index]!
    if (powerShellHereStringQuote !== null) {
      if (
        character === powerShellHereStringQuote &&
        command[index + 1] === '@' &&
        (index === 0 || command[index - 1] === '\n')
      ) {
        powerShellHereStringQuote = null
        index += 1
      }
      continue
    }
    if (inComment) {
      if (character !== '\n') continue
      inComment = false
      comments.push({ start: commentStart, end: index })
    }
    if (escaping) {
      escaping = false
      continue
    }
    if (character === '\\' && quote !== "'") {
      escaping = true
      continue
    }
    if (inBackticks) {
      if (character === '`') inBackticks = false
      continue
    }
    if (quote !== null) {
      if (character === (quote === "$'" ? "'" : quote)) quote = null
      continue
    }
    if (character === '$' && (command[index + 1] === '$' || command[index + 1] === "'")) {
      if (command[index + 1] === "'") quote = "$'"
      index += 1
      continue
    }
    if (
      character === '@' &&
      (command[index + 1] === '"' || command[index + 1] === "'") &&
      (command[index + 2] === '\n' || (command[index + 2] === '\r' && command[index + 3] === '\n'))
    ) {
      powerShellHereStringQuote = command[index + 1] as '"' | "'"
      index += 1
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      continue
    }
    if (character === '`') {
      inBackticks = true
      continue
    }
    if (
      character === '#' &&
      (index === 0 || /\s/u.test(command[index - 1]!) || ';&|('.includes(command[index - 1]!))
    ) {
      inComment = true
      commentStart = index
      continue
    }
    if (character === '$' && command[index + 1] === '{') {
      parameterExpansionDepth += 1
      index += 1
      continue
    }
    if (character === '{' && parameterExpansionDepth > 0) {
      parameterExpansionDepth += 1
      continue
    }
    if (character === '}' && parameterExpansionDepth > 0) {
      parameterExpansionDepth -= 1
      continue
    }
    if (character === '(') {
      substitutionDepth += 1
      continue
    }
    if (character === ')' && substitutionDepth > 0) {
      substitutionDepth -= 1
      continue
    }
    if (substitutionDepth > 0 || parameterExpansionDepth > 0) continue

    if (character === '<' && command[index + 1] === '<') {
      if (command[index + 2] === '<') {
        index += 2
        continue
      }
      const stripTabs = command[index + 2] === '-'
      const delimiter = readHeredocDelimiter(command, index + (stripTabs ? 3 : 2), stripTabs)
      if (delimiter === null) {
        return { firstCommand: command.trim(), remainingCommand: null }
      }
      heredocs.push(delimiter.heredoc)
      index = delimiter.end - 1
      continue
    }

    const isDoubleOperator =
      (character === '&' && command[index + 1] === '&') ||
      (character === '|' && (command[index + 1] === '|' || command[index + 1] === '&'))
    const isRedirectionAmpersand =
      character === '&' &&
      (command[index - 1] === '>' || command[index - 1] === '<' || command[index + 1] === '>')
    if ((!isDoubleOperator && !';&|\n'.includes(character)) || isRedirectionAmpersand) continue

    if (character === '\n' && heredocs.length > 0) {
      const separator = separatorBeforeHeredocs
      const firstCommand = commandWithoutShellComments(
        command,
        separator?.index ?? index,
        comments,
      ).trimStart()
      const commandBeforeHeredocs = separator
        ? command.slice(separator.index + separator.length, index).trim()
        : ''
      const commandFollowingHeredocs = commandAfterHeredocs(command, index + 1, heredocs)
      const remainingCommand = [commandBeforeHeredocs, commandFollowingHeredocs]
        .filter((part): part is string => Boolean(part))
        .join('\n')
      return {
        firstCommand,
        remainingCommand: remainingCommand || null,
      }
    }
    if (heredocs.length > 0) {
      separatorBeforeHeredocs ??= {
        index,
        length: isDoubleOperator ? 2 : 1,
      }
      if (isDoubleOperator) index += 1
      continue
    }

    const firstCommand = commandWithoutShellComments(command, index, comments).trimStart()
    let nextCommandIndex = index + (isDoubleOperator ? 2 : 1)
    while (/\s/u.test(command[nextCommandIndex] ?? '')) nextCommandIndex += 1
    const nextCommand = command.slice(nextCommandIndex).trim()
    return {
      firstCommand,
      remainingCommand: nextCommand || null,
    }
  }

  if (inComment) comments.push({ start: commentStart, end: command.length })
  return {
    firstCommand: commandWithoutShellComments(command, command.length, comments).trim(),
    remainingCommand: null,
  }
}

function withoutShellLineContinuations(command: string, joinCrlf = true): string {
  let normalizedCommand = ''
  let quote: ShellQuote | null = null
  let escaping = false

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index]!
    if (escaping) {
      normalizedCommand += character
      escaping = false
      continue
    }
    if (character === '\\' && quote !== "'") {
      if (quote !== "$'" && command[index + 1] === '\n') {
        index += 1
        continue
      }
      if (
        joinCrlf &&
        quote !== "$'" &&
        command[index + 1] === '\r' &&
        command[index + 2] === '\n'
      ) {
        index += 2
        continue
      }
      normalizedCommand += character
      escaping = true
      continue
    }
    if (quote !== null) {
      if (character === (quote === "$'" ? "'" : quote)) quote = null
    } else if (character === '$' && (command[index + 1] === '$' || command[index + 1] === "'")) {
      if (command[index + 1] === "'") quote = "$'"
      normalizedCommand += command.slice(index, index + 2)
      index += 1
      continue
    } else if (character === '"' || character === "'") {
      quote = character
    }
    normalizedCommand += character
  }

  return normalizedCommand
}

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu

export function commandDisplayText(command: string): string {
  return withVisibleControlCharacters(withoutShellWrapper(command))
}

export function withVisibleControlCharacters(text: string): string {
  return text.replace(CONTROL_CHARACTERS, (character) =>
    character === '\u007f' ? '␡' : String.fromCharCode(0x2400 + character.charCodeAt(0)),
  )
}

function withoutShellWrapper(command: string): string {
  const trimmed = command.trim()
  const split = splitFirstShellCommand(trimmed)
  if (split.remainingCommand !== null) return trimmed
  const joined = trimmed.includes('\\\n') ? withoutShellLineContinuations(trimmed, false) : trimmed
  let tokens = tokenizeShellCommand(joined)
  const executable = tokens?.[0]?.split(/[\\/]/u).at(-1)?.toLowerCase()
  const program = executable?.replace(/\.exe$/u, '')
  if (!tokens || !executable || !program) return trimmed
  if (joined !== trimmed && WINDOWS_SHELL_PROGRAMS.has(executable)) {
    tokens = tokenizeShellCommand(trimmed)
    if (!tokens || tokens[0]?.split(/[\\/]/u).at(-1)?.toLowerCase() !== executable) return trimmed
  }
  const scriptIndex = SHELL_PROGRAMS.has(program)
    ? shellCommandArgumentIndex(program, tokens, 1)
    : WINDOWS_SHELL_PROGRAMS.has(executable)
      ? windowsShellScriptIndex(program, tokens)
      : null
  if (scriptIndex === null || scriptIndex !== tokens.length - 1) return trimmed
  return tokens[scriptIndex]?.trim() || trimmed
}

function windowsShellScriptIndex(shell: string, tokens: ReadonlyArray<string>): number | null {
  for (let index = 1; index < tokens.length; index += 1) {
    const option = tokens[index]!.toLowerCase()
    if (shell === 'cmd') {
      if (option === '/c') return index + 1
      if (!option.startsWith('/')) return null
      continue
    }
    const parameter = powerShellParameter(option)
    if (parameter === 'command') return index + 1
    if (isPwshVersion(shell, parameter)) return null
    if (parameter && POWERSHELL_OPTIONS_WITH_VALUE.has(parameter)) {
      index += 1
      continue
    }
    if (!parameter || !POWERSHELL_FLAGS.has(parameter)) return null
  }
  return null
}

const POWERSHELL_PROGRAMS = new Set(['powershell', 'pwsh'])

const POWERSHELL_VERBS = new Set(
  `Add Approve Assert Backup Block Build Checkpoint Clear Close Compare Complete Compress Confirm Connect Convert ConvertFrom ConvertTo Copy Debug Deny Deploy Disable Disconnect Dismount Edit Enable Enter Exit Expand Export Find ForEach Format Get Grant Group Hide Import Initialize Install Invoke Join Limit Lock Measure Merge Mount Move New Open Optimize Out Ping Pop Protect Publish Push Read Receive Redo Register Remove Rename Repair Request Reset Resize Resolve Restart Restore Resume Revoke Save Search Select Send Set Show Skip Sort Split Start Step Stop Submit Suspend Switch Sync Tee Test Trace Unblock Undo Uninstall Unlock Unprotect Unpublish Unregister Update Use Wait Watch Where Write`.split(
    ' ',
  ),
)

function isPowerShellCmdlet(word: string): boolean {
  const cmdlet = /^([A-Z][a-z]+(?:[A-Z][a-z]+)?)-[A-Z][A-Za-z]*$/u.exec(word)
  return cmdlet !== null && POWERSHELL_VERBS.has(cmdlet[1]!)
}

export function commandHighlightLanguage(command: string): 'powershell' | 'shellscript' {
  const program = /^(?:&\s*)?(?:"([^"]*)"|'([^']*)'|(\S+))/u.exec(command.trim())
  const name = (program?.[1] ?? program?.[2] ?? program?.[3] ?? '')
    .split(/[\\/]/u)
    .at(-1)
    ?.toLowerCase()
    .replace(/\.exe$/u, '')
  if (name && POWERSHELL_PROGRAMS.has(name)) return 'powershell'
  return isPowerShellScript(command) ? 'powershell' : 'shellscript'
}

function isPowerShellScript(command: string): boolean {
  let rest: string | null = command.trim()
  if (/^&\s*\S/u.test(rest)) return true
  for (let segment = 0; rest && segment < MAX_COMMAND_SEGMENTS; segment += 1) {
    const { firstCommand, remainingCommand } = splitFirstShellCommand(rest)
    const statement = firstCommand.trim()
    if (
      /^\$(?:env|global|local|script):/iu.test(statement) ||
      /^\$[A-Za-z_]\w*\s+=/u.test(statement) ||
      isPowerShellCmdlet(statement.match(/^\S+/u)?.[0] ?? '')
    ) {
      return true
    }
    rest = remainingCommand
  }
  return false
}
