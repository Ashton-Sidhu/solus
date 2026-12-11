import { useHostQuery, useHostQueryStates } from "@solus-mobile/app/use-host-query";
import {
  nextDiffCursor,
  pullRequestDiffPatch,
  type PullRequestDiffPage,
} from "@solus-mobile/features/prs/lib/pull-request-diff-pages";
import type { PullRequestRevision } from "@solus-mobile/features/prs/pull-request-diffs";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { shownValue } from "@solus-mobile/lib/host-query";
import { useLocale, useMessages } from "gt-react-native";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";

import { solus } from "../../runtime";
import {
  parsedPullRequestDiff,
  withWithheldFiles,
  type WithheldFileLoad,
} from "./pullRequestDiffPages";

export { pullRequestParams, type PullRequestDiffParams, type PullRequestParams } from "./pullRequestRef";
import type { PullRequestDiffParams } from "./pullRequestRef";

const NO_PAGES: readonly PullRequestDiffPage[] = [];
const NO_KEYS: readonly string[] = [];

export function usePullRequestDiffEntry(navigation: {
  readonly addListener: (
    type: "transitionStart" | "transitionEnd",
    listener: (event: { readonly data: { readonly closing: boolean } }) => void,
  ) => () => void;
}) {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    if (ready) return;
    let opening = false;
    let closing = false;
    const finish = () => {
      if (!closing) setReady(true);
    };
    const removeStart = navigation.addListener("transitionStart", ({ data }) => {
      closing = data.closing;
      if (!closing) opening = true;
    });
    const removeEnd = navigation.addListener("transitionEnd", ({ data }) => {
      closing = data.closing;
      if (!closing) finish();
    });
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (!opening) finish();
      });
    });
    const fallback = setTimeout(finish, 1_000);
    return () => {
      removeStart();
      removeEnd();
      cancelAnimationFrame(frame);
      clearTimeout(fallback);
    };
  }, [navigation, ready]);
  return ready;
}

export function usePullRequestDiff(
  params: PullRequestDiffParams,
  revision: PullRequestRevision | null,
) {
  const diffs = solus.pullRequestDiffs;
  const messages = useMessages();
  const locale = useLocale();
  const { environmentId: hostId, projectId: projectPath, number, commit } = params;
  const baseSha = revision?.baseSha;
  const headSha = revision?.headSha;
  const keyOf = useCallback(
    (path?: string) =>
      baseSha === undefined || headSha === undefined
        ? null
        : diffs.diffKey(
            {
              hostId,
              projectPath,
              number,
              ...(commit ? { commitSha: commit } : {}),
              ...(path === undefined ? {} : { path }),
            },
            { baseSha, headSha },
          ),
    [diffs, hostId, projectPath, number, commit, baseSha, headSha],
  );
  const key = keyOf();
  const query = useHostQuery(diffs.diffs, key);
  const pages = query.data?.pages ?? NO_PAGES;

  const [withheld, setWithheld] = useState<{
    readonly key: string | null;
    readonly paths: readonly string[];
  }>({ key, paths: NO_KEYS });
  const withheldPaths = withheld.key === key ? withheld.paths : NO_KEYS;
  const withheldKeys = useMemo(
    () => withheldPaths.flatMap((path) => keyOf(path) ?? []),
    [withheldPaths, keyOf],
  );
  const withheldStates = useHostQueryStates(diffs.diffs, withheldKeys);
  const scope = key ?? "";
  const withheldFilesReadable = pages[0]?.withheldFilesReadable === true;
  const parsed = useMemo(() => {
    const loads = new Map<string, WithheldFileLoad>();
    withheldPaths.forEach((path, index) => {
      const state = withheldStates[index];
      if (state === undefined) return;
      const page = shownValue(state)?.pages[0];
      loads.set(
        path,
        page
          ? { status: "loaded", page }
          : state.kind === "failed"
            ? { status: "error" }
            : { status: "loading" },
      );
    });
    return withWithheldFiles(
      parsedPullRequestDiff(pages, scope, messages, locale),
      loads,
      withheldFilesReadable,
      scope,
      messages,
      locale,
    );
  }, [pages, scope, messages, locale, withheldPaths, withheldStates, withheldFilesReadable]);
  const withheldRefetching = withheldStates.some((state) => state.kind === "loading");
  const loadWithheldFile = (path: string) => {
    if (!withheldPaths.includes(path)) {
      setWithheld({ key, paths: [...withheldPaths, path] });
      return;
    }
    const withheldKey = keyOf(path);
    if (withheldKey) void diffs.diffs.refresh(withheldKey);
  };

  const patch = useMemo(() => pullRequestDiffPatch(pages), [pages]);
  const nextCursor = nextDiffCursor(pages);
  const error = query.error ? (errorDisplayMessage(query.error, messages) ?? query.error.message) : null;
  const canLoadMore = key !== null && diffs.canLoadMore(key);
  const loadMore = useCallback(() => {
    if (canLoadMore && key !== null) void diffs.loadMore(key);
  }, [diffs, key, canLoadMore]);
  const retry = () => {
    if (key === null) return;
    void (nextCursor !== null && query.data ? diffs.loadMore(key) : diffs.diffs.refresh(key));
  };
  const refreshAll = () =>
    Promise.all([
      ...(key === null ? [] : [diffs.diffs.refresh(key)]),
      ...withheldKeys.map((withheldKey) => diffs.diffs.refresh(withheldKey)),
    ]);
  const [refreshing, setRefreshing] = useState(false);
  const onPullRefresh = () => {
    setRefreshing(true);
    void refreshAll().finally(() => setRefreshing(false));
  };
  return {
    isPending: query.isPending,
    error,
    refresh: () => void refreshAll(),
    retry,
    parsed,
    loadWithheldFile,
    withheldRefetching,
    patch,
    nextCursor,
    canLoadMore,
    loadMore,
    refreshing,
    onPullRefresh,
  };
}
