const ESC = '\u001b'

interface Attributes {
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  inverse: boolean
  fg: string
  bg: string
}

function parsePen(pen: string): Attributes {
  const attributes: Attributes = {
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    strike: false,
    inverse: false,
    fg: '',
    bg: '',
  }
  if (pen !== '') applySgr(attributes, pen.split(';').map(Number))
  return attributes
}

function extendedColor(
  code: number,
  params: ReadonlyArray<number>,
  index: number,
): [string | undefined, number] {
  const mode = params[index + 1]
  if (mode === 5) {
    const value = params[index + 2]
    return value === undefined || value > 255
      ? [undefined, index + 3]
      : [`${code};5;${value}`, index + 3]
  }
  if (mode === 2) {
    const [r, g, b] = [params[index + 2], params[index + 3], params[index + 4]]
    if (r === undefined || g === undefined || b === undefined) return [undefined, index + 5]
    return [`${code};2;${r & 255};${g & 255};${b & 255}`, index + 5]
  }
  return [undefined, index + 2]
}

function applySgr(attributes: Attributes, params: ReadonlyArray<number>): void {
  if (params.length === 0) params = [0]
  for (let index = 0; index < params.length;) {
    const code = params[index]!
    if (code === 0 || Number.isNaN(code)) {
      Object.assign(attributes, parsePen(''))
    } else if (code === 1) attributes.bold = true
    else if (code === 2) attributes.dim = true
    else if (code === 3) attributes.italic = true
    else if (code === 4) attributes.underline = true
    else if (code === 7) attributes.inverse = true
    else if (code === 9) attributes.strike = true
    else if (code === 22) attributes.bold = attributes.dim = false
    else if (code === 23) attributes.italic = false
    else if (code === 24) attributes.underline = false
    else if (code === 27) attributes.inverse = false
    else if (code === 29) attributes.strike = false
    else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) attributes.fg = String(code)
    else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107))
      attributes.bg = String(code)
    else if (code === 39) attributes.fg = ''
    else if (code === 49) attributes.bg = ''
    else if (code === 38 || code === 48 || code === 58) {
      const [color, next] = extendedColor(code, params, index)
      if (color !== undefined && code !== 58) attributes[code === 38 ? 'fg' : 'bg'] = color
      index = next
      continue
    }
    index += 1
  }
}

const SGR_PATTERN = new RegExp(`${ESC}\\[[0-9;:]*m`, 'gu')

export function terminalOutputPlainText(text: string): string {
  return text.replace(SGR_PATTERN, '')
}
