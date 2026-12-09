import { untrack } from 'svelte'

class ToastSurface {
  private targets = $state.raw<readonly HTMLElement[]>([])

  get target(): HTMLElement | null {
    return this.targets.at(-1) ?? null
  }

  attach(target: HTMLElement): () => void {
    this.targets = [...untrack(() => this.targets), target]
    return () => {
      this.targets = this.targets.filter((attached) => attached !== target)
    }
  }
}

export const toastSurface = new ToastSurface()
