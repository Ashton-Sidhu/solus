const ESC = '\u001b'

const SGR_PATTERN = new RegExp(`${ESC}\\[[0-9;:]*m`, 'gu')

export function terminalOutputPlainText(text: string): string {
  return text.replace(SGR_PATTERN, '')
}
