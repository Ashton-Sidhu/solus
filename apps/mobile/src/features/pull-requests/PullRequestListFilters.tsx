import {
  DEFAULT_PULL_REQUEST_LIST_PREFERENCES,
  type PullRequestListPreferences,
} from "@solus-mobile/features/workspace/list-preferences";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Platform, ScrollView } from "react-native";
import type { MenuProps } from "../../components/ui/Menu.types";
import { useHostDisplay } from "../../lib/use-host-display";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import {
  distinctIgnoringCase,
  includesIgnoringCase,
  toggledPullRequestLabels,
} from "./pullRequestList";
import type { MessageResolver } from "../../i18n/messages";

const STATES = {
  open: msg("Open", { $context: "pull request state filter" }),
  closed: msg("Closed", { $context: "pull request state filter" }),
  merged: msg("Merged", { $context: "pull request state filter" }),
  all: msg("All states"),
};
const INVOLVEMENT = {
  all: msg("All PRs"),
  reviewing: msg("Your review"),
  authored: msg("By you"),
  assigned: msg("Assigned to you"),
  others: msg("Others' PRs"),
};
const DRAFTS = { all: msg("All drafts"), only: msg("Drafts only"), hide: msg("Hide drafts") };
const REVIEWS = {
  all: msg("All reviews"),
  approved: msg("Approved", { $context: "review status filter" }),
  "changes-requested": msg("Changes requested"),
  "review-required": msg("Review required"),
  none: msg("No reviews"),
};
const CHECKS = {
  all: msg("All checks"),
  passing: msg("Passing", { $context: "CI checks filter" }),
  failing: msg("Failing", { $context: "CI checks filter" }),
  pending: msg("Pending", { $context: "CI checks filter" }),
};
const CHECKS_TITLES = {
  passing: msg("Passing checks"),
  failing: msg("Failing checks"),
  pending: msg("Pending checks"),
};
const SORTS = {
  updated: msg("Recently updated"),
  created: msg("Newest created"),
  oldest: msg("Oldest updated"),
};
const resolveOptions = <Key extends string>(
  options: Readonly<Record<Key, string>>,
  resolve: MessageResolver,
) =>
  Object.fromEntries(Object.entries<string>(options).map(([key, title]) => [key, resolve(title)]));
const ROW_STYLE =
  Platform.OS === "android"
    ? { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8, gap: 8 }
    : { paddingHorizontal: 16, paddingTop: 2, paddingBottom: 10, gap: 8 };
const id = (field: string, value: string) => JSON.stringify([field, value]);
function choices(field: string, options: Readonly<Record<string, string>>, selected: string) {
  return Object.entries(options).map(([value, title]) => ({
    id: id(field, value),
    title,
    state: value === selected ? ("on" as const) : ("off" as const),
  }));
}

export interface PullRequestFilterMenu {
  readonly actions: MenuProps["actions"];
  readonly onSelect: (id: string) => void;
  readonly customized: boolean;
}

export function usePullRequestListFilters(props: {
  readonly hosts: readonly { id: string; label: string }[];
  readonly value: PullRequestListPreferences;
  readonly solusProjectId: string | null;
  readonly onChange: (value: PullRequestListPreferences, solusProjectId: string | null) => void;
  readonly authors: readonly string[];
  readonly labels: readonly string[];
  readonly labelColors: Readonly<Record<string, string>>;
  readonly projects: readonly { id: string; title: string }[];
  readonly onSearch: (kind: "labels" | "authors") => void;
}) {
  const { value, solusProjectId } = props;
  const display = useHostDisplay();
  const m = useMessages();
  const selectedLabels = distinctIgnoringCase(value.filters.labels?.flat() ?? []);
  const author = value.filters.author;
  const change = (next: PullRequestListPreferences) => props.onChange(next, solusProjectId);
  const changeFilters = (filters: PullRequestListPreferences["filters"]) =>
    change({ ...value, filters });
  const selectedProject = value.project
    ? JSON.stringify([value.project.hostId, value.project.projectPath])
    : solusProjectId
      ? JSON.stringify(["", solusProjectId])
      : "";
  const select = (event: string) => {
    let selection: unknown;
    try {
      selection = JSON.parse(event);
    } catch {
      return;
    }
    if (
      !Array.isArray(selection) ||
      selection.length !== 2 ||
      typeof selection[0] !== "string" ||
      typeof selection[1] !== "string"
    )
      return;
    const [field, next] = selection;
    switch (field) {
      case "host":
        if (next === "") change({ ...value, hostId: null });
        else if (props.hosts.some((host) => host.id === next))
          change({
            ...value,
            hostId: next,
            project: value.project?.hostId === next ? value.project : null,
          });
        break;
      case "reset":
        props.onChange(
          {
            ...DEFAULT_PULL_REQUEST_LIST_PREFERENCES,
            hostId: next === "host" ? null : value.hostId,
          },
          null,
        );
        break;
      case "state":
        change({ ...value, state: next as PullRequestListPreferences["state"] });
        break;
      case "involvement":
        change({ ...value, involvement: next as PullRequestListPreferences["involvement"] });
        break;
      case "sort":
        change({ ...value, sort: next as PullRequestListPreferences["sort"] });
        break;
      case "project": {
        let picked: unknown = null;
        try {
          picked = next ? JSON.parse(next) : null;
        } catch {
          return;
        }
        if (
          Array.isArray(picked) &&
          typeof picked[0] === "string" &&
          typeof picked[1] === "string"
        ) {
          if (picked[0] === "") props.onChange({ ...value, project: null }, picked[1]);
          else
            props.onChange(
              { ...value, project: { hostId: picked[0], projectPath: picked[1] } },
              null,
            );
        } else props.onChange({ ...value, project: null }, null);
        break;
      }
      case "label": {
        const labels = toggledPullRequestLabels(selectedLabels, next);
        const { labels: _labels, ...rest } = value.filters;
        changeFilters(labels.length ? { ...rest, labels: labels.map((label) => [label]) } : rest);
        break;
      }
      case "labels": {
        const { labels: _labels, ...rest } = value.filters;
        changeFilters(rest);
        break;
      }
      case "author": {
        const { author: _author, ...rest } = value.filters;
        changeFilters(next ? { ...rest, author: next } : rest);
        break;
      }
      case "search":
        if (next === "labels" || next === "authors") props.onSearch(next);
        break;
      case "draft": {
        const { draft: _draft, ...rest } = value.filters;
        changeFilters(next === "all" ? rest : { ...rest, draft: next as "only" | "hide" });
        break;
      }
      case "review": {
        const { review: _review, ...rest } = value.filters;
        changeFilters(
          next === "all"
            ? rest
            : {
                ...rest,
                review: next as NonNullable<PullRequestListPreferences["filters"]["review"]>,
              },
        );
        break;
      }
      case "checks": {
        const { checks: _checks, ...rest } = value.filters;
        changeFilters(
          next === "all"
            ? rest
            : {
                ...rest,
                checks: next as NonNullable<PullRequestListPreferences["filters"]["checks"]>,
              },
        );
        break;
      }
    }
  };
  const count =
    Number(value.state !== "open") +
    Number(value.involvement !== "all") +
    Number(Boolean(author)) +
    selectedLabels.length +
    Number(Boolean(value.filters.draft)) +
    Number(Boolean(value.filters.review)) +
    Number(Boolean(value.filters.checks)) +
    Number(selectedProject !== "");
  const more: MenuProps["actions"] = [
    {
      id: "drafts",
      title: value.filters.draft
        ? m(DRAFTS[value.filters.draft])
        : m(msg("Drafts", { $context: "filter menu" })),
      subactions: choices("draft", resolveOptions(DRAFTS, m), value.filters.draft ?? "all"),
    },
    {
      id: "reviews",
      title: value.filters.review
        ? m(REVIEWS[value.filters.review])
        : m(msg("Reviews", { $context: "filter menu" })),
      subactions: choices("review", resolveOptions(REVIEWS, m), value.filters.review ?? "all"),
    },
    {
      id: "checks",
      title: value.filters.checks
        ? m(CHECKS_TITLES[value.filters.checks])
        : m(msg("Checks", { $context: "filter menu" })),
      subactions: choices("checks", resolveOptions(CHECKS, m), value.filters.checks ?? "all"),
    },
    {
      id: "projects",
      title:
        props.projects.find((project) => project.id === selectedProject)?.title ??
        m(msg("Project", { $context: "filter menu" })),
      subactions: choices(
        "project",
        Object.fromEntries([
          ["", m(msg("All projects"))],
          ...props.projects.map((project) => [project.id, project.title]),
        ]),
        selectedProject,
      ),
    },
    {
      id: "sort",
      title: m(SORTS[value.sort]),
      subactions: choices("sort", resolveOptions(SORTS, m), value.sort),
    },
  ];
  const reset = (withHost: boolean): MenuProps["actions"][number] => ({
    id: id("reset", withHost ? "host" : ""),
    title: m(msg("Reset filters")),
    attributes: {
      disabled: count === 0 && value.sort === "updated" && (!withHost || value.hostId === null),
    },
  });
  const labels = distinctIgnoringCase([...selectedLabels, ...props.labels]).slice(0, 60);
  const authors = distinctIgnoringCase([
    ...(author && author !== "me" ? [author] : []),
    ...props.authors,
  ]).slice(0, 60);
  const hostActions = choices(
    "host",
    Object.fromEntries([
      ["", m(msg("All environments"))],
      ...display.rows(props.hosts, (host) => host.id).map((host) => [host.id, host.label]),
    ]),
    value.hostId ?? "",
  );
  const stateActions = choices("state", resolveOptions(STATES, m), value.state);
  const involvementActions = choices(
    "involvement",
    resolveOptions(INVOLVEMENT, m),
    value.involvement,
  );
  const labelActions: MenuProps["actions"] = [
    { id: id("search", "labels"), title: m(msg("Search labels…")), image: "magnifyingglass" },
    {
      id: id("labels", ""),
      title: m(msg("All labels")),
      state: selectedLabels.length ? "off" : "on",
    },
    ...labels.map((label) => {
      const key = label.toLowerCase();
      const color = Object.hasOwn(props.labelColors, key) ? props.labelColors[key] : undefined;
      return {
        id: id("label", label),
        title: label,
        state: includesIgnoringCase(selectedLabels, label) ? ("on" as const) : ("off" as const),
        ...(color ? { image: "circle.fill", imageColor: color } : {}),
      };
    }),
  ];
  const authorActions: MenuProps["actions"] = [
    { id: id("search", "authors"), title: m(msg("Search authors…")), image: "magnifyingglass" },
    ...choices(
      "author",
      Object.fromEntries([
        ["", m(msg("All authors"))],
        ["me", m(msg("Me", { $context: "author filter, the current user" }))],
        ...authors.map((login) => [login, login]),
      ]),
      author ?? "",
    ),
  ];
  const customized = count > 0 || value.sort !== "updated" || value.hostId !== null;
  const headerMenu: PullRequestFilterMenu | null =
    Platform.OS === "android"
      ? {
          actions: [
            {
              id: "environment",
              title: m(msg("Environment", { $context: "filter menu" })),
              subactions: hostActions,
            },
            {
              id: "state",
              title: m(msg("State", { $context: "filter menu" })),
              subactions: stateActions,
            },
            {
              id: "involvement",
              title: m(msg("Involvement", { $context: "filter menu" })),
              subactions: involvementActions,
            },
            {
              id: "labels",
              title: m(msg("Labels", { $context: "filter menu" })),
              subactions: labelActions,
            },
            {
              id: "author",
              title: m(msg("Author", { $context: "filter menu" })),
              subactions: authorActions,
            },
            ...more,
            reset(true),
          ],
          onSelect: select,
          customized,
        }
      : null;
  return {
    headerMenu,
    select,
    count,
    more,
    reset,
    environmentLabel:
      props.hosts.length > 1
        ? (props.hosts.find((host) => host.id === value.hostId)?.label ??
          m(msg("All environments")))
        : null,
    environmentActions: hostActions,
    state: value.state,
    stateActions,
    involvement: value.involvement,
    involvementActions,
    selectedLabelCount: selectedLabels.length,
    labelActions,
    author,
    authorActions,
  };
}

export function PullRequestListFilters(props: {
  readonly sidebar?: boolean;
  readonly filters: ReturnType<typeof usePullRequestListFilters>;
  readonly savedViewsMenu: ReactNode;
}) {
  const { count, more, reset, select, author, selectedLabelCount } = props.filters;
  const gt = useGT();
  const m = useMessages();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ overflow: "visible" }}
      contentContainerStyle={
        props.sidebar && Platform.OS === "android"
          ? { ...ROW_STYLE, paddingHorizontal: 20 }
          : ROW_STYLE
      }
    >
      {props.savedViewsMenu}
      {Platform.OS === "android" ? null : (
        <ListFilterMenu
          label={count ? String(count) : gt("Filters")}
          icon
          active={count > 0}
          accessibilityLabel={
            count
              ? gt(
                  "{count, plural, one {Filters, {count} active} other {Filters, {count} active}}",
                  { count },
                )
              : gt("More filters")
          }
          actions={[...more, reset(false)]}
          onSelect={select}
        />
      )}
      {props.filters.environmentLabel !== null ? (
        <ListFilterMenu
          label={props.filters.environmentLabel}
          accessibilityLabel={gt("Choose pull request environment")}
          actions={props.filters.environmentActions}
          onSelect={select}
        />
      ) : null}
      <ListFilterMenu
        label={m(STATES[props.filters.state])}
        active={props.filters.state !== "open"}
        accessibilityLabel={gt("Filter by state")}
        actions={props.filters.stateActions}
        onSelect={select}
      />
      <ListFilterMenu
        label={m(INVOLVEMENT[props.filters.involvement])}
        active={props.filters.involvement !== "all"}
        accessibilityLabel={gt("Filter by involvement")}
        actions={props.filters.involvementActions}
        onSelect={select}
      />
      <ListFilterMenu
        label={
          selectedLabelCount
            ? gt("Labels {count}", { count: selectedLabelCount })
            : gt("Labels", { $context: "filter menu" })
        }
        active={selectedLabelCount > 0}
        accessibilityLabel={gt("Filter by label")}
        actions={props.filters.labelActions}
        onSelect={select}
      />
      <ListFilterMenu
        label={
          author === "me" ? gt("By you") : (author ?? gt("Author", { $context: "filter menu" }))
        }
        active={Boolean(author)}
        accessibilityLabel={gt("Filter by author")}
        actions={props.filters.authorActions}
        onSelect={select}
      />
    </ScrollView>
  );
}
