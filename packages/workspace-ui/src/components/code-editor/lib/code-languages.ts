import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StringStream } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags } from '@lezer/highlight'

/**
 * The languages of the shared code editor, and their colors. A stream
 * tokenizer for each is enough: the editor colors the text and does not
 * parse it. The colors are the transcript's code colors, from Solus tokens,
 * so light and dark both read and code reads the same anywhere in Solus.
 */

export type CodeLanguage = 'json' | 'typescript' | 'css' | 'shell' | 'text'

/** A key is a string that a colon follows. */
function jsonToken(stream: StringStream): string | null {
  if (stream.eatSpace()) return null
  if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return stream.match(/^\s*:/, false) ? 'propertyName' : 'string'
  if (stream.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return 'number'
  if (stream.match(/^(?:true|false|null)\b/)) return 'atom'
  stream.next()
  return 'punctuation'
}

const TS_KEYWORDS = /^(?:async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|finally|for|from|function|if|import|in|instanceof|interface|let|new|of|return|satisfies|static|switch|throw|try|type|typeof|var|void|while|yield|as)\b/
const TS_ATOMS = /^(?:true|false|null|undefined|this)\b/

interface ScriptState {
  /** In a block comment that goes on to the next line. */
  inComment: boolean
  /** In a template string that goes on to the next line. */
  inTemplate: boolean
}

function scriptToken(stream: StringStream, state: ScriptState): string | null {
  if (state.inComment) {
    state.inComment = !stream.skipTo('*/')
    if (state.inComment) stream.skipToEnd()
    else stream.match('*/')
    return 'comment'
  }
  if (state.inTemplate) {
    state.inTemplate = !readTemplate(stream)
    return 'string'
  }
  if (stream.eatSpace()) return null
  if (stream.match('//')) {
    stream.skipToEnd()
    return 'comment'
  }
  if (stream.match('/*')) {
    state.inComment = true
    return scriptToken(stream, state)
  }
  if (stream.match('`')) {
    state.inTemplate = !readTemplate(stream)
    return 'string'
  }
  if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'(?:[^'\\]|\\.)*'?/)) return 'string'
  if (stream.match(/^\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?n?/)) return 'number'
  if (stream.match(TS_KEYWORDS)) return 'keyword'
  if (stream.match(TS_ATOMS)) return 'atom'
  if (stream.match(/^[A-Z][\w$]*/)) return 'typeName'
  if (stream.match(/^[a-zA-Z_$][\w$]*(?=\s*\()/)) return 'function'
  if (stream.match(/^[a-zA-Z_$][\w$]*/)) return 'variableName'
  stream.next()
  return 'punctuation'
}

/** Reads a template string to its closing backtick; false when the line ends first. */
function readTemplate(stream: StringStream): boolean {
  while (!stream.eol()) {
    const char = stream.next()
    if (char === '\\') stream.next()
    else if (char === '`') return true
  }
  return false
}

interface CssState {
  inComment: boolean
  /** How many blocks the text is in: a name before a colon in a block is a property, outside one it is a selector. */
  depth: number
}

function cssToken(stream: StringStream, state: CssState): string | null {
  if (state.inComment) {
    state.inComment = !stream.skipTo('*/')
    if (state.inComment) stream.skipToEnd()
    else stream.match('*/')
    return 'comment'
  }
  if (stream.eatSpace()) return null
  if (stream.match('/*')) {
    state.inComment = true
    return cssToken(stream, state)
  }
  if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'(?:[^'\\]|\\.)*'?/)) return 'string'
  if (state.depth > 0 && stream.match(/^#[0-9a-fA-F]{3,8}\b/)) return 'number'
  if (stream.match(/^-?(?:\d+\.?\d*|\.\d+)(?:[a-zA-Z]+|%)?/)) return 'number'
  if (stream.match(/^@[\w-]+/)) return 'keyword'
  if (stream.match(/^[\w-]+(?=\()/)) return 'function'
  if (state.depth > 0 && stream.match(/^-?-?[a-zA-Z_][\w-]*(?=\s*:(?!:))/)) return 'propertyName'
  if (stream.match(/^--[\w-]+/)) return 'propertyName'
  if (stream.match(/^[.#][\w-]+/)) return 'typeName'
  if (stream.match(/^[a-zA-Z_][\w-]*/)) return state.depth > 0 ? 'atom' : 'typeName'
  const char = stream.next()
  if (char === '{') state.depth++
  if (char === '}') state.depth = Math.max(0, state.depth - 1)
  return 'punctuation'
}

const SHELL_KEYWORDS = /^(?:if|then|elif|else|fi|for|while|until|do|done|case|esac|in|function|return|export|local)\b/

interface ShellState {
  /** The next word is a command: at the start of a line, and after `|`, `&&`, `;`, or a keyword such as `then`. */
  commandNext: boolean
}

function shellToken(stream: StringStream, state: ShellState): string | null {
  if (stream.sol()) state.commandNext = true
  if (stream.eatSpace()) return null
  if (stream.match('#')) {
    stream.skipToEnd()
    return 'comment'
  }
  if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'[^']*'?/)) {
    state.commandNext = false
    return 'string'
  }
  if (stream.match(/^\$\{[^}]*\}?/) || stream.match(/^\$(?:[A-Za-z_]\w*|[0-9@#?$!*-])/)) return 'variable'
  if (stream.match(SHELL_KEYWORDS)) {
    state.commandNext = true
    return 'keyword'
  }
  // An assignment before a command leaves the command still to come.
  if (state.commandNext && stream.match(/^[A-Za-z_]\w*=[^\s|&;]*/)) return 'variable'
  if (stream.match(/^-{1,2}[\w-]+/)) return 'atom'
  if (stream.match(/^\d+\b/)) return 'number'
  if (stream.match(/^[^\s|&;()<>"'$`#]+/)) {
    if (!state.commandNext) return null
    state.commandNext = false
    return 'function'
  }
  const char = stream.next()
  if (char && '|&;(`'.includes(char)) state.commandNext = true
  return 'punctuation'
}

const json = StreamLanguage.define({ name: 'json', token: jsonToken })
const css = StreamLanguage.define<CssState>({
  name: 'css',
  startState: () => ({ inComment: false, depth: 0 }),
  token: cssToken,
  tokenTable: { function: tags.function(tags.variableName) },
})
const shell = StreamLanguage.define<ShellState>({
  name: 'shell',
  startState: () => ({ commandNext: true }),
  token: shellToken,
  tokenTable: { function: tags.function(tags.variableName), variable: tags.special(tags.variableName) },
})
const typescript = StreamLanguage.define<ScriptState>({
  name: 'typescript',
  startState: () => ({ inComment: false, inTemplate: false }),
  token: scriptToken,
  tokenTable: { function: tags.function(tags.variableName) },
})

const highlight = HighlightStyle.define([
  { tag: tags.propertyName, color: 'var(--solus-imported-syntax-property, var(--solus-text-secondary))' },
  { tag: tags.string, color: 'var(--solus-imported-syntax-string, var(--solus-art-3))' },
  { tag: tags.number, color: 'var(--solus-imported-syntax-number, var(--solus-art-5))' },
  { tag: tags.atom, color: 'var(--solus-imported-syntax-constant, var(--solus-art-4))' },
  { tag: tags.keyword, color: 'var(--solus-imported-syntax-keyword, var(--solus-accent))' },
  { tag: tags.comment, color: 'var(--solus-imported-syntax-comment, var(--muted-foreground))', fontStyle: 'italic' },
  { tag: tags.function(tags.variableName), color: 'var(--solus-imported-syntax-function, var(--solus-art-4))' },
  { tag: tags.typeName, color: 'var(--solus-imported-syntax-type, var(--solus-art-4))' },
  { tag: tags.special(tags.variableName), color: 'var(--solus-imported-syntax-variable-special, var(--solus-imported-syntax-variable, var(--solus-art-5)))' },
  { tag: tags.punctuation, color: 'var(--solus-imported-syntax-punctuation, var(--solus-text-tertiary))' },
])

/** The language and its colors; plain text has neither. */
export function codeLanguage(language: CodeLanguage): Extension[] {
  switch (language) {
    case 'json':
      return [json, syntaxHighlighting(highlight)]
    case 'typescript':
      return [typescript, syntaxHighlighting(highlight)]
    case 'css':
      return [css, syntaxHighlighting(highlight)]
    case 'shell':
      return [shell, syntaxHighlighting(highlight)]
    case 'text':
      return []
  }
}

/** The language of a source file, from its name. */
export function codeLanguageOfPath(path: string): CodeLanguage {
  if (/\.json$/i.test(path)) return 'json'
  if (/\.[cm]?[jt]sx?$/i.test(path)) return 'typescript'
  return 'text'
}
