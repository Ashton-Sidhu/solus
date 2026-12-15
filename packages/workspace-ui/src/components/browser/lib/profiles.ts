import type {
  BrowserOpenRequest,
  BrowserPage,
  BrowserTarget,
} from "@solus/contracts/browser-types"


export function targetProjectRoot(target: BrowserTarget): string | undefined {
  return target.kind === "url" ? target.projectRoot : undefined
}

export function projectRootOf(page: BrowserPage): string | undefined {
  return targetProjectRoot(page.target)
}

export function openRequestFor(
  target: BrowserTarget,
  chosenProjectRoot: string | undefined,
  chosenProfileId: string | null,
): BrowserOpenRequest {
  const request: BrowserOpenRequest = { target }
  if (chosenProfileId && targetProjectRoot(target) === chosenProjectRoot) {
    request.profileId = chosenProfileId
  }
  return request
}

export type ProfileSelection = "page" | "next"

export function profileRowTitle(
  selection: ProfileSelection,
  isSelected: boolean,
  name: string,
): string {
  if (selection === "page") {
    return isSelected
      ? `This page is signed in as ${name}`
      : `Open this address again as ${name}`
  }
  return isSelected ? `The next page opens as ${name}` : `Open the next page as ${name}`
}
