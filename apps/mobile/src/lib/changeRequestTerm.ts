import type { ChangeRequestTerminology } from "@solus-mobile/lib/client/source-control-core/shared/definition";

type ChangeRequestTermKind = "mr" | "cr" | "pr";

export function changeRequestTermKind(
  terminology: Pick<ChangeRequestTerminology, "singular">,
): ChangeRequestTermKind {
  if (terminology.singular === "merge request") return "mr";
  if (terminology.singular === "change request") return "cr";
  return "pr";
}
