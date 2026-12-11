import { CheckoutTree, type CheckoutTreeView } from "@solus-mobile/features/files/checkout-tree";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { msg } from "gt-react-native";
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";

import { m } from "../../i18n/messages";
import { solus } from "../../runtime";
import { useDebouncedValue } from "./useDebouncedValue";

const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_QUERY_MAX_LENGTH = 256;

const NO_TREE_VIEW: CheckoutTreeView = {
  rows: [],
  expandedPaths: new Set(),
  loadingPaths: new Set(),
  selectedPath: null,
  error: null,
  isPending: false,
  isRefreshing: false,
  isSearchTruncated: false,
};
const readNoTreeView = () => NO_TREE_VIEW;
const subscribeToNothing = () => () => {};

export function useCheckoutTree(input: {
  readonly hostId: string | null;
  readonly cwd: string | null;
  readonly searchQuery: string;
  readonly otherFolders?: string;
}) {
  const { hostId, cwd } = input;
  const otherFolders = input.otherFolders ?? "";
  const tree = useMemo(
    () => (hostId !== null && cwd !== null ? new CheckoutTree(solus.files, hostId, cwd) : null),
    [hostId, cwd],
  );
  const query = input.searchQuery.trim().slice(0, SEARCH_QUERY_MAX_LENGTH);
  const settledQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const activeQuery = query === "" ? "" : settledQuery;
  useEffect(() => tree?.mount(), [tree]);
  useLayoutEffect(() => {
    tree?.search(activeQuery, otherFolders === "" ? [] : otherFolders.split("\0"));
  }, [tree, activeQuery, otherFolders]);
  const view = useSyncExternalStore(
    tree ? tree.changes.subscribe : subscribeToNothing,
    tree ? tree.view : readNoTreeView,
  );
  return {
    tree,
    view,
    isPending: view.isPending || query !== activeQuery,
    error: view.error && (errorDisplayMessage(view.error, m) ?? m(msg("Files unavailable"))),
  };
}
