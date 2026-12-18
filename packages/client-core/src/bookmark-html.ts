import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { browserWebUrl, pageBookmark, type Bookmark } from '@solus/contracts/browser-library'

type HtmlNode = DefaultTreeAdapterMap['node']

export function readBookmarkHtml(html: string): Bookmark[] {
  const bookmarks: Bookmark[] = []
  function walk(node: HtmlNode, path: string[], depth: number) {
    if (depth > 64 || !('childNodes' in node)) return
    let folder = ''
    for (const child of node.childNodes) {
      if (!('tagName' in child)) continue
      const title = child.childNodes.map(text => 'value' in text ? text.value : '').join('').trim()
      if (child.tagName === 'a') {
        const url = browserWebUrl(child.attrs.find(attr => attr.name === 'href')?.value ?? '')
        if (url) bookmarks.push({ ...pageBookmark(url, title), folder: path.join('/') })
      } else if (child.tagName === 'h3') {
        folder = title
      } else {
        walk(child, child.tagName === 'dl' && folder ? [...path,folder] : path, depth + 1)
      }
    }
  }
  walk(parse(html), [], 0)
  return bookmarks
}

export function bookmarkHtml(items: Bookmark[]): string {
  function escape(value: string) {
    return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  }
  const folders = new Map<string, Bookmark[]>()
  for (const item of items) {
    if (!browserWebUrl(item.url)) continue
    const group = folders.get(item.folder) ?? []
    group.push(item)
    folders.set(item.folder,group)
  }
  const lines = ['<!DOCTYPE NETSCAPE-Bookmark-file-1>', '<meta charset="UTF-8">', '<title>Solus bookmarks</title>', '<DL><p>']
  for (const [folder, group] of folders) {
    if (folder) lines.push('<DT><H3>' + escape(folder) + '</H3><DL><p>')
    for (const item of group) lines.push('<DT><A HREF="' + escape(item.url) + '">' + escape(item.title) + '</A>')
    if (folder) lines.push('</DL><p>')
  }
  return lines.concat('</DL><p>').join('\n')
}
