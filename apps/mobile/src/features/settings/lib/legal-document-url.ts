const LEGAL_DOCUMENT_URLS = {
  privacy: "https://solus.sh/privacy",
  terms: "https://solus.sh/terms",
} as const;

export type LegalDocument = keyof typeof LEGAL_DOCUMENT_URLS;

export function legalDocumentUrl(document: LegalDocument): string {
  return LEGAL_DOCUMENT_URLS[document];
}

function webDocumentIdentity(value: string): string | null {
  try {
    const url = new URL(value);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.origin}${pathname}`;
  } catch {
    return null;
  }
}

export function isLegalDocumentUrl(value: string): boolean {
  const identity = webDocumentIdentity(value);
  return Object.values(LEGAL_DOCUMENT_URLS).some((url) => url === identity);
}
