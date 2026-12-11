import { useListened } from "@solus-mobile/app/app-context";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { sessionSearchHistoryPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { rememberSearchQuery } from "@solus/client-core/session-search-history";
import { useGT } from "gt-react-native";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { solus } from "../../runtime";

const readScope = () => solus.sessionCache.scope();

export function useThreadSearchHistory(onRecall: (query: string) => void, onClear?: () => void) {
  const gt = useGT();
  const scope = useListened(solus.account.changes, readScope);
  const history = useDevicePreference(solus.devicePreferences, sessionSearchHistoryPreference);
  const queries = history?.[scope] ?? [];
  const updateHistory = (update: (queries: readonly string[]) => readonly string[]) => {
    if (scope !== readScope()) return;
    const current = solus.devicePreferences.get(sessionSearchHistoryPreference);
    solus.devicePreferences.set(sessionSearchHistoryPreference, {
      ...current,
      [scope]: update(current?.[scope] ?? []),
    });
  };
  const remember = (query: string) => {
    if (query.trim().length > 0) updateHistory((history) => rememberSearchQuery(history, query));
  };
  const menu: AppBarMenu | null =
    queries.length === 0
      ? null
      : {
          title: gt("Recent searches"),
          icon: "clock",
          items: [
            ...queries.map((query) => ({
              id: `search:${query}`,
              title: query,
              onPress: () => {
                if (scope === readScope()) onRecall(query);
              },
            })),
            {
              id: "clear-search-history",
              title: gt("Clear search history"),
              onPress: () => {
                if (scope !== readScope()) return;
                onClear?.();
                updateHistory(() => []);
              },
            },
          ],
        };
  return { remember, menu };
}
