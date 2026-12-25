import type { BrowserAgentUse } from "@solus/contracts/browser-types"

const PHRASE_FOR = new Map<string, string>([
  ["browser_open", "opening this page"],
  ["browser_navigate", "navigating this page"],
  ["browser_resize", "resizing this page"],
  ["browser_set_appearance", "changing this page's appearance"],
  ["browser_snapshot", "taking a snapshot of this page"],
  ["click", "clicking in this page"],
  ["hover", "hovering in this page"],
  ["type", "typing in this page"],
  ["select", "choosing an option in this page"],
  ["press", "pressing a key in this page"],
  ["scroll", "scrolling this page"],
  ["drag", "dragging in this page"],
  ["browser_status", "checking this page"],
  ["browser_manage", "checking browser history"],
  ["find", "finding text on this page"],
  ["dialog", "answering a dialog on this page"],
  ["upload", "uploading a file to this page"],
  ["browser_evaluate", "reading this page"],
  ["browser_wait_for", "waiting on this page"],
  ["browser_record_start", "recording this page"],
  ["browser_record_stop", "saving a recording of this page"],
])

export function agentUseSentence(use: BrowserAgentUse): string {
  const phrase = PHRASE_FOR.get(use.verb) ?? use.verb
  return use.running > 0
    ? `An agent is ${phrase} right now.`
    : `An agent was ${phrase} a moment ago.`
}
