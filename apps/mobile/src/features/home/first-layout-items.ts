import { useState } from "react";

export function useFirstLayoutItems<T>(items: readonly T[], laidOut: boolean): readonly T[] {
  const [first, setFirst] = useState<readonly T[] | null>(null);
  if (!laidOut && first === null && items.length > 0) setFirst(items);
  return laidOut || first === null ? items : first;
}
