export interface DescriptionDraft {
  readonly key: string
  readonly observedAt: number | undefined
  readonly body: string | null
  readonly saves: number
}

export function descriptionDraftInForce(draft: DescriptionDraft | null, key: string, observedAt: number | undefined): DescriptionDraft | null {
  if (draft === null || draft.key !== key || (draft.saves === 0 && draft.body === null)) return null
  if (draft.saves > 0) return draft.observedAt === observedAt ? draft : { ...draft, observedAt }
  return observedAt !== undefined && draft.observedAt === observedAt ? draft : null
}

export function startDescriptionSave(draft: DescriptionDraft | null, detail: { readonly url: string; readonly observedAt?: number | undefined }, body: string): DescriptionDraft {
  const saves = draft?.key === detail.url ? draft.saves : 0
  return { key: detail.url, observedAt: detail.observedAt, body, saves: saves + 1 }
}

export function settleDescriptionSave(draft: DescriptionDraft | null, key: string, saved: boolean): DescriptionDraft | null {
  if (draft === null || draft.key !== key || draft.saves === 0) return draft
  const saves = draft.saves - 1
  return { ...draft, saves, body: saved || saves > 0 ? draft.body : null }
}
