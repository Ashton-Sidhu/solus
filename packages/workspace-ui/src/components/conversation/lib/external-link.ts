function isWebUrl(href: string): boolean {
  try {
    const { protocol } = new URL(href)
    return protocol === "http:" || protocol === "https:"
  } catch {
    return false
  }
}

export function selectedWebUrl(text: string): string | null {
  const selected = text.trim();
  if (!selected || /\s/.test(selected)) return null;
  const href = /^www\./i.test(selected) ? `https://${selected}` : selected;
  if (!/^https?:\/\//i.test(href)) return null;
  return isWebUrl(href) ? href : null;
}
