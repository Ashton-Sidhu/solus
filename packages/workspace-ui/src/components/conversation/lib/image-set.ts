const IMAGE = String.raw`!\[(?:\\.|[^\]\\])*\]\((?:<[^>\n]*>|\([^()\n]*\)|[^()<>\n])*\)`
const IMAGE_SET_RE = new RegExp(String.raw`^\s*${IMAGE}(?:(?:\s|\\\n)*${IMAGE})+\s*$`)

export function isImageSet(paragraph: string): boolean {
  return paragraph.includes('![') && IMAGE_SET_RE.test(paragraph)
}
