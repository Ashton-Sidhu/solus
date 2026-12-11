import { splitMarkdownLinkSearchAndHash, normalizeMarkdownLinkDestination } from '../shared/markdownLinks'

export function markdownImageSourceFragment(source: string): string {
  return splitMarkdownLinkSearchAndHash(normalizeMarkdownLinkDestination(source)).hash
}
