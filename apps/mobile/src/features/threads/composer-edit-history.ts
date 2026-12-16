interface Snapshot {
  text: string;
  start: number;
  end: number;
}

export class ComposerEditHistory {
  private readonly undo: Snapshot[] = [];
  private readonly redo: Snapshot[] = [];
  private editedAt = 0;
  private nextCaret = -1;
  private inserted = false;
  text: string;

  constructor(text: string) {
    this.text = text;
  }

  record(before: Snapshot, text: string, separate = false) {
    if (before.text === text) return;
    const now = Date.now();
    const delta = text.length - before.text.length;
    const single = !separate && before.start === before.end && Math.abs(delta) === 1;
    if (!single || now - this.editedAt > 500 || this.nextCaret !== before.start || this.inserted !== (delta > 0)) {
      this.undo.push(before);
      if (this.undo.length > 50) this.undo.shift();
    }
    this.editedAt = single ? now : 0;
    this.nextCaret = before.start + delta;
    this.inserted = delta > 0;
    this.redo.length = 0;
    this.text = text;
  }

  move(before: Snapshot, direction: "undo" | "redo") {
    const next = this[direction].pop();
    if (!next) return;
    this[direction === "undo" ? "redo" : "undo"].push(before);
    this.editedAt = 0;
    this.text = next.text;
    return next;
  }
}
