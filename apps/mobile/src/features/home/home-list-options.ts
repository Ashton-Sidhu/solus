import type { SessionListItem } from "@solus-mobile/features/sessions/session-list-layout";
import { Listeners } from "@solus-mobile/lib/listeners";
import { useListened } from "@solus-mobile/app/app-context";
import {
  sessionListFiltersPreference,
  type SessionListFilters,
} from "@solus-mobile/features/preferences/device-preference-fields";
import {
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

import { solus } from "../../runtime";

export interface HomeListOptions {
  readonly selectedHostId: string | null;
  readonly selectedFolderKey: string | null;
}

function defaultHomeListOptions(filters?: SessionListFilters): HomeListOptions {
  return {
    selectedHostId: filters?.hostId ?? null,
    selectedFolderKey: filters?.folderKey ?? null,
  };
}

class ListOptionsState {
  readonly changes = new Listeners();
  constructor(private value: HomeListOptions) {}
  read = (): HomeListOptions => this.value;
  update(patch: Partial<HomeListOptions>): HomeListOptions {
    const next = { ...this.value, ...patch };
    if (next.selectedHostId === this.value.selectedHostId && next.selectedFolderKey === this.value.selectedFolderKey)
      return this.value;
    this.value = next;
    this.changes.notify();
    return next;
  }
}

type ListSource = "home" | "sidebar";
export interface DisplayedSessionList {
  readonly readItems: () => readonly SessionListItem[];
  readonly visible: boolean;
}
type DisplayedLists = Partial<Record<ListSource, DisplayedSessionList>>;

interface HomeListOptionsContextValue {
  readonly displayed: DisplayedLists;
  readonly state: ListOptionsState;
  readonly updateOptions: (patch: Partial<HomeListOptions>) => void;
}

const HomeListOptionsContext = createContext<HomeListOptionsContextValue | null>(null);

export function HomeListOptionsProvider({ children }: PropsWithChildren) {
  const [state] = useState(
    () => new ListOptionsState(defaultHomeListOptions(solus.devicePreferences.get(sessionListFiltersPreference))),
  );
  const [displayed] = useState<DisplayedLists>(() => ({}));
  const value = useMemo(
    () => ({
      displayed,
      state,
      updateOptions: (patch: Partial<HomeListOptions>) => {
        const current = state.read();
        const next = state.update(patch);
        if (next !== current)
          solus.devicePreferences.set(sessionListFiltersPreference, {
            hostId: next.selectedHostId,
            folderKey: next.selectedFolderKey,
          });
      },
    }),
    [displayed, state],
  );
  return createElement(HomeListOptionsContext, { value }, children);
}

export function useDisplayedSessionList(source: ListSource, readItems: DisplayedSessionList["readItems"], visible: boolean) {
  const displayed = useContext(HomeListOptionsContext)?.displayed;
  useLayoutEffect(() => {
    if (!displayed) return;
    const current = { readItems, visible };
    displayed[source] = current;
    return () => {
      if (displayed[source] === current) delete displayed[source];
    };
  }, [displayed, source, readItems, visible]);
}

const FALLBACK_STATE = new ListOptionsState(defaultHomeListOptions());

export function useHomeListOptions(availableHostIds?: ReadonlySet<string>) {
  const shared = useContext(HomeListOptionsContext);
  const state = shared?.state ?? FALLBACK_STATE;
  const options = useListened(state.changes, state.read);
  const updateOptions = shared?.updateOptions ?? ((patch: Partial<HomeListOptions>) => void state.update(patch));
  const selectedHostId =
    options.selectedHostId !== null &&
    (!availableHostIds?.size || availableHostIds.has(options.selectedHostId))
      ? options.selectedHostId
      : null;
  const resolvedOptions: HomeListOptions = { selectedHostId, selectedFolderKey: options.selectedFolderKey };
  return {
    displayed: shared?.displayed,
    options: resolvedOptions,
    readOptions: state.read,
    setSelectedHostId: (value: string | null) => updateOptions({ selectedHostId: value }),
    setSelectedFolderKey: (value: string | null) => updateOptions({ selectedFolderKey: value }),
  } as const;
}
