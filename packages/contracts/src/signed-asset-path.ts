export function isSignedAssetPath(path: string): boolean {
  return /^\/api\/assets\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(path)
}
