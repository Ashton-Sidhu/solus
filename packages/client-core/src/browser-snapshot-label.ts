export function browserSnapshotLabel(snapshot: { title: string; url: string }): string {
  const title = snapshot.title.trim()
  if (title && !isAddressTitle(title, snapshot.url)) return title
  return lastPathSegment(snapshot.url) || 'Browser screenshot'
}

function isAddressTitle(title: string, url: string): boolean {
  const bare = (address: string) => decoded(address.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').replace(/\/+$/, ''))
  return bare(title) === bare(url)
}

function lastPathSegment(url: string): string {
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return ''
  }
  return decoded(path.split('/').filter(Boolean).at(-1) ?? '')
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
