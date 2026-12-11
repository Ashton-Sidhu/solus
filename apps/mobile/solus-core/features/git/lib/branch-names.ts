const LATIN_FOLDS = new Map([
  ['Ŀ', 'L'], ['ŀ', 'l'], ['ŉ', 'n'], ['Đ', 'D'], ['đ', 'd'], ['Ð', 'D'], ['ð', 'd'], ['ß', 'ss'], ['ẞ', 'SS'],
  ['Ł', 'L'], ['ł', 'l'], ['Ø', 'O'], ['ø', 'o'], ['Æ', 'AE'], ['æ', 'ae'], ['Œ', 'OE'], ['œ', 'oe'], ['Þ', 'TH'],
  ['þ', 'th'], ['Ħ', 'H'], ['ħ', 'h'], ['ı', 'i'], ['ĸ', 'q'], ['Ŋ', 'N'], ['ŋ', 'n'], ['Ŧ', 'T'], ['ŧ', 't'],
])
const LATIN_FOLD_PATTERN = new RegExp(`[${Array.from(LATIN_FOLDS.keys()).join('')}]`, 'g')

function foldLatinDiacritics(text: string): string {
  return text
    .replace(LATIN_FOLD_PATTERN, (letter) => LATIN_FOLDS.get(letter) ?? letter)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
}

function sanitizeBranchFragment(raw: string): string {
  const normalized = foldLatinDiacritics(raw)
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/^[./\s_-]+|[./\s_-]+$/g, '')
  const fragment = normalized
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/\/+/g, '/')
    .replace(/-+/g, '-')
    .replace(/^[./_-]+|[./_-]+$/g, '')
    .slice(0, 64)
    .replace(/[./_-]+$/g, '')
  return fragment.length > 0 ? fragment : 'update'
}

export function sanitizeFeatureBranchName(raw: string): string {
  const sanitized = sanitizeBranchFragment(raw)
  return sanitized.includes('/') ? sanitized : `feature/${sanitized}`
}

export function resolveAutoFeatureBranchName(existingBranchNames: readonly string[], preferredBranch?: string): string {
  const preferred = preferredBranch?.trim()
  const base = sanitizeFeatureBranchName(preferred && preferred.length > 0 ? preferred : 'feature/update')
  const existingNames = existingBranchNames.map((name) => name.toLowerCase())
  const existing = new Set(existingNames)
  const parts = base.split('/')
  let resolved = ''
  for (const [index, part] of parts.entries()) {
    const stem = resolved ? `${resolved}/${part}` : part
    let candidate = stem
    let suffix = 2
    while (existing.has(candidate) || (index === parts.length - 1 && existingNames.some((name) => name.startsWith(`${candidate}/`)))) {
      candidate = `${stem}-${suffix}`
      suffix += 1
    }
    resolved = candidate
  }
  return resolved
}

export function sanitizeNewRefName(rawName: string): string {
  return rawName.trim().replace(/[ \t\n\r\f\v]+/g, '-')
}
