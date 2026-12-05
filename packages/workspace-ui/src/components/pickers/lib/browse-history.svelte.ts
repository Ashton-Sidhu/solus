export class BrowseHistory {
  #visited = $state<string[]>([]);
  #position = $state(-1);

  get canGoBack(): boolean {
    return this.#position > 0;
  }

  get canGoForward(): boolean {
    return this.#position < this.#visited.length - 1;
  }

  reset(directory: string): void {
    this.#visited.splice(0, this.#visited.length, directory);
    this.#position = 0;
  }

  visit(directory: string): void {
    if (directory === this.#visited[this.#position]) return;
    this.#visited.splice(this.#position + 1, this.#visited.length, directory);
    this.#position = this.#visited.length - 1;
  }

  back(): string | null {
    if (!this.canGoBack) return null;
    this.#position -= 1;
    return this.#visited[this.#position];
  }

  forward(): string | null {
    if (!this.canGoForward) return null;
    this.#position += 1;
    return this.#visited[this.#position];
  }
}
