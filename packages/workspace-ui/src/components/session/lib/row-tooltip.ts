import type { Attachment } from "svelte/attachments";

export interface RowTooltip {
  isOpen: () => boolean;
  isQuiet: () => boolean;
  close: () => void;
}

export function closesRowTooltip(tooltip: RowTooltip): Attachment<HTMLElement> {
  return (row) => {
    if (!tooltip.isOpen()) return;
    if (tooltip.isQuiet()) {
      tooltip.close();
      return;
    }
    const closeWhenElsewhere = (event: PointerEvent) => {
      if (!(event.target instanceof Node && row.contains(event.target))) tooltip.close();
    };
    window.addEventListener("pointermove", closeWhenElsewhere, { passive: true });
    return () => window.removeEventListener("pointermove", closeWhenElsewhere);
  };
}
