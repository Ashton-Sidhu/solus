export function sameNameHostAddresses(hosts: readonly { id: string; label: string; url: string }[]): Map<string, string> {
  const hostsByLabel = new Map<string, number>()
  for (const host of hosts) hostsByLabel.set(host.label, (hostsByLabel.get(host.label) ?? 0) + 1)
  const addresses = new Map<string, string>()
  for (const host of hosts) {
    if ((hostsByLabel.get(host.label) ?? 0) < 2 || !host.url) continue
    addresses.set(host.id, host.url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, ''))
  }
  return addresses
}
