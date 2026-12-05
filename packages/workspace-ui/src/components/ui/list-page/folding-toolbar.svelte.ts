import { tick } from 'svelte'

const FOLD_AFTER_PX = 48

export class FoldingToolbar {
  private searchFocused = $state(false)
  private pinned = $state(false)
  private pointerHeld = false
  private foldAfterPress = false

  constructor(
    private readonly scrollTop: () => number,
    private readonly hasQuery: () => boolean,
    private readonly searchField: () => HTMLInputElement | null | undefined,
  ) {}

  get condensed(): boolean {
    return (
      this.scrollTop() > FOLD_AFTER_PX && !this.hasQuery() && !this.searchFocused && !this.pinned
    )
  }

  searchFocusChanged = (focused: boolean): void => {
    if (!focused && this.pointerHeld) {
      this.foldAfterPress = true
      return
    }
    this.foldAfterPress = false
    this.searchFocused = focused
    if (!focused) this.pinned = false
  }

  pressStarted = (): void => {
    this.pointerHeld = true
  }

  pressEnded = (): void => {
    this.pointerHeld = false
    if (this.foldAfterPress) this.searchFocusChanged(false)
  }

  unfoldSearch = (): void => {
    this.pinned = true
    void tick().then(() => this.searchField()?.focus())
  }
}
