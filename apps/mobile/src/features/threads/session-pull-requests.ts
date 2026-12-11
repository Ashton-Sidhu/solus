import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

type PullRequestState = "open" | "closed" | "merged";

export interface SessionPullRequestMark {
  readonly kind: "pull-request";
  readonly others: number;
  readonly number: number;
  readonly state: PullRequestState | null;
  readonly isDraft: boolean;
  readonly url: string;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly textClassName: string;
}

const STATE_TEXT_CLASS: Record<PullRequestState, string> = {
  open: "text-adaptive-emerald-600-400",
  merged: "text-adaptive-violet-600-400",
  closed: "text-adaptive-rose-600-400",
};

function isShown(link: SessionPullRequestLink): boolean {
  if (link.missing) return false;
  const [host, owner, repo] = link.repository.split("/");
  return Boolean(host && owner && repo);
}

function isOpen(link: SessionPullRequestLink): boolean {
  return link.snapshot === undefined || link.snapshot.state === "open";
}

function updatedAtOf(link: SessionPullRequestLink): number {
  const at = link.snapshot ? Date.parse(link.snapshot.updatedAt) : link.linkedAt;
  return Number.isNaN(at) ? 0 : at;
}

function currentLink(shown: readonly SessionPullRequestLink[]): SessionPullRequestLink {
  const open = shown.filter(isOpen);
  const candidates = open.length > 0 ? open : shown;
  const timeOf = open.length > 0 ? (link: SessionPullRequestLink) => link.linkedAt : updatedAtOf;
  let current = candidates[0]!;
  for (const link of candidates) if (timeOf(link) > timeOf(current)) current = link;
  return current;
}

export function presentSessionPullRequests(
  links: readonly SessionPullRequestLink[],
  resolve: MessageResolver = m,
): SessionPullRequestMark | null {
  const shown = links.filter(isShown);
  if (shown.length === 0) return null;
  const link = currentLink(shown);
  const states = shown.map((entry) => entry.snapshot?.state ?? "open");
  const overall = shown.every((entry) => entry.snapshot?.state === "open" && entry.snapshot.draft)
    ? "draft"
    : states.includes("open")
      ? "open"
      : states.every((entry) => entry === "merged")
        ? "merged"
        : "closed";
  const linkedCount = shown.length > 1 ? shown.length : null;
  const state =
    linkedCount === null ? (link.snapshot?.state ?? null) : overall === "draft" ? "open" : overall;
  const isDraft =
    linkedCount === null ? link.snapshot?.draft === true && state === "open" : overall === "draft";
  return {
    kind: "pull-request",
    others: shown.length - 1,
    number: link.number,
    state,
    isDraft,
    url: link.url,
    label: linkedCount === null ? String(link.number) : `+${linkedCount}`,
    accessibilityLabel:
      linkedCount === null
        ? resolve(
            msg(
              "{term, select, mr {#{number} merge request {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}} cr {#{number} change request {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}} other {#{number} pull request {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}}}",
              {
                number: String(link.number),
                term: "pr",
                state: state === null ? "pending" : isDraft ? "draft" : state,
              },
            ),
          )
        : resolve(
            msg(
              "{term, select, mr {{count, plural, one {{count} linked merge requests, overall {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}} other {{count} linked merge requests, overall {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}}}} cr {{count, plural, one {{count} linked change requests, overall {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}} other {{count} linked change requests, overall {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}}}} other {{count, plural, one {{count} linked pull requests, overall {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}} other {{count} linked pull requests, overall {state, select, pending {status pending} draft {draft} open {open} merged {merged} other {closed}}}}}}",
              { count: linkedCount, term: "pr", state: overall },
            ),
          ),
    textClassName: state === null || isDraft ? "text-foreground-muted" : STATE_TEXT_CLASS[state],
  };
}

export function sessionPullRequestAction(
  mark: SessionPullRequestMark,
  resolve: MessageResolver = m,
) {
  return mark.others > 0
    ? {
        kind: "list" as const,
        accessibilityLabel: resolve(msg("Show {label}", { label: mark.accessibilityLabel })),
      }
    : {
        kind: "open" as const,
        accessibilityLabel: resolve(msg("Open {label}", { label: mark.accessibilityLabel })),
      };
}
