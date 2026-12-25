interface SavedField {
  issueId: string
  text: string
}

/** The user's edit of one issue field. It shows the saved text until the user types, so a value that loads later still appears. */
export class IssueFieldDraft {
  #held = $state.raw<SavedField | null>(null)
  #edited = false
  // Derived, so an editor bound to it does not sync again when the text is the same.
  readonly value: string = $derived.by(() => this.#current?.text ?? this.saved().text)

  constructor(private readonly saved: () => SavedField) {}

  get isEdited(): boolean {
    return this.#edited && this.#current !== null
  }

  edit(text: string): void {
    this.#held = { issueId: this.saved().issueId, text }
    this.#edited = true
  }

  discard(): void {
    this.#held = null
    this.#edited = false
  }

  /** Writes an edit once. A failed write keeps the text, and text typed during the write stays an edit. */
  async save(text: string, write: (text: string) => Promise<boolean>): Promise<void> {
    if (!this.isEdited) return
    const saved = this.saved()
    if (text === saved.text) return this.discard()
    this.#held = { issueId: saved.issueId, text }
    this.#edited = false
    const written = await write(text)
    if (this.#held?.issueId !== saved.issueId) return
    if (!written) this.#edited = true
    else if (!this.#edited) this.#held = null
  }

  get #current(): SavedField | null {
    return this.#held?.issueId === this.saved().issueId ? this.#held : null
  }
}
