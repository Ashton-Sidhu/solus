const normalizeHostname = (host: string): string =>
  host
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/u, '')

const parseIpv4Address = (host: string): readonly number[] | null => {
  const parts = normalizeHostname(host).split('.').map(Number)
  return parts.length === 4 &&
    parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    ? parts
    : null
}

export const isLocalLoopbackHost = (host: string): boolean => {
  const normalized = normalizeHostname(host)
  if (normalized === 'localhost' || normalized === '::1') return true
  return parseIpv4Address(normalized)?.[0] === 127
};
