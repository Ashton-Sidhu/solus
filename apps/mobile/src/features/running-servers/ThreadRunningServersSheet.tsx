import { StackActions, useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { serverUrlsFromText, stopRefusalText } from "@solus/contracts/running-servers";
import { groupRunningServers, runningServerFolderPaths, runningServerLabel, type RunningServerGroup, type RunningServersController, type RunningServersRow } from "@solus/client-core/running-servers";
import { useListened } from "@solus-mobile/app/app-context";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useGT } from "gt-react-native";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ContentStatus } from "../../components/ui/ContentBand";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { solus } from "../../runtime";
import { useSessionFolders, useSessionStore } from "../threads/use-session-controller";
import { runningServersFor } from "./running-servers-store";

const noSubscribe = () => () => {};
const shownByDefault = 4;

type Target = { environmentId: string; threadId: string };

export function ThreadRunningServersSheet({ route }: StaticScreenProps<Target>) {
  const target = route.params;
  const scope = useListened(solus.account.changes, solus.sessionCache.scope);
  return <RunningServersSheet key={JSON.stringify([scope, target.environmentId, target.threadId])} target={target} />;
}

function RunningServersSheet({ target }: { target: Target }) {
  const { environmentId, threadId } = target;
  const navigation = useNavigation();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const session = useSessionStore(target);
  const cwd = useSyncExternalStore(session?.meta.subscribe ?? noSubscribe, () => session?.metaSnapshotOf().run.workingDirectory);
  const folders = useSessionFolders(target);
  const checkoutPaths = useMemo(() => runningServerFolderPaths(cwd, folders), [cwd, folders]);
  const store = runningServersFor(environmentId);
  const state = useSyncExternalStore(store.subscribe, () => store.revision);
  const mayUse = useListened(solus.connections.changes, () => solus.connections.may(environmentId, "host.use"));
  const canView = !!session && mayUse;
  const connected = canView && store.status !== "disconnected";
  const connectionGeneration = useListened(solus.connections.changes, () => solus.connections.state(environmentId)?.sessionGeneration);
  const [showOther, setShowOther] = useState(false);
  const [editingUrls, setEditingUrls] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [savingUrls, setSavingUrls] = useState(false);
  const urlPath = selectedPath && checkoutPaths.includes(selectedPath) ? selectedPath : checkoutPaths[0];
  const { sessionRows, otherRows } = useMemo(
    () => store.rowsForScope({ checkoutPaths, sessionId: threadId }),
    [store, state, checkoutPaths, threadId],
  );
  useEffect(() => {
    if (canView && focused) return store.retainCheckouts(checkoutPaths);
  }, [store, canView, focused, checkoutPaths]);

  const editUrls = connected && urlPath && !editingUrls
    ? () => setEditingUrls(true)
    : undefined;

  const isShowingOther = showOther && otherRows.length > 0;
  const rows = isShowingOther ? otherRows : sessionRows;
  const isEmpty = store.status === "ready" && rows.length === 0;

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={editingUrls ? "Server URLs" : "Running servers"} onClose={() => navigation.goBack()}
        dismissDisabled={savingUrls}
        actions={editUrls && !isEmpty ? [{ accessibilityLabel: "Server URLs", icon: "link", onPress: editUrls }] : undefined}
      />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1 bg-screen"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-3 px-5 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {!connected ? (
            <EmptyState
              variant="plain"
              title="Host disconnected"
              detail="Connect to this session’s host to see its servers."
            />
          ) : editingUrls && urlPath ? (
            <>
              <Button label="Back to servers" disabled={savingUrls} onPress={() => setEditingUrls(false)} />
              {checkoutPaths.length > 1 ? checkoutPaths.map((path) => (
                <Pressable key={path} accessibilityRole="radio" accessibilityState={{ checked: path === urlPath, disabled: savingUrls }} disabled={savingUrls}
                  onPress={() => setSelectedPath(path)} className="rounded-xl bg-secondary p-3">
                  <AppText>{path === urlPath ? "✓ " : ""}{path}</AppText>
                </Pressable>
              )) : null}
              <ServerUrlsForm key={JSON.stringify([connectionGeneration, urlPath])} store={store} path={urlPath} saving={savingUrls}
                onSaving={setSavingUrls} onSaved={() => setEditingUrls(false)} />
            </>
          ) : (
            <RunningServerList
              target={target}
              store={store}
              rows={rows}
              isEmpty={isEmpty}
              otherCount={otherRows.length}
              isShowingOther={isShowingOther}
              onToggleOther={() => setShowOther(!isShowingOther)}
              onEditUrls={editUrls}
            />
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

type ServerActions = {
  target: Target;
  mayStop: boolean;
  busy: boolean;
  run: (action: () => Promise<string | void>) => Promise<void>;
};

function ServerPort({ target, row, compact, mayStop, busy, run }: ServerActions & { row: RunningServersRow; compact: boolean }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { server, endpoint } = row;
  const label = runningServerLabel(row);
  const provider = server.startedBy.kind === "agent" ? server.startedBy.provider : undefined;
  const driver = provider === "claude-code" ? "claudeAgent" : provider === "codex" ? "codex" : null;
  const canStop = mayStop && server.actions.canStop;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${gt("Open")} ${label} ${row.label}`}
        disabled={busy}
        className={`min-h-12 flex-row items-center gap-2 px-2 active:opacity-70 ${compact ? "shrink-0" : "flex-1"}`}
        onPress={() => void run(async () => {
          const tabId = await solus.browser.open(target.environmentId, endpoint.url);
          if (navigation.isFocused()) navigation.navigate("ThreadBrowserPreview", { ...target, tabId });
        })}
      >
        {!compact ? (
          <>
            {driver ? <ProviderIcon provider={driver} size={16} /> : (
              <SymbolView name={server.startedBy.kind === "terminal" ? "terminal" : "globe"} size={16} tintColorClassName="accent-foreground-muted" />
            )}
            <AppText className="flex-1" numberOfLines={1}>{label}</AppText>
          </>
        ) : null}
        <AppText className="font-mono text-primary-text">:{endpoint.port}</AppText>
      </Pressable>
      <Menu
        accessibilityLabel={`${gt("More actions")} · ${endpoint.port}`}
        title={`${label} · ${row.label}`}
        actions={[
          { id: "copy", title: gt("Copy URL"), image: "doc.on.doc", attributes: { disabled: busy } },
          ...(canStop ? [{ id: "stop", title: gt("Stop", { $context: "verb, button" }), image: "stop", attributes: { destructive: true, disabled: busy } }] : []),
        ]}
        onPressAction={({ nativeEvent }) => {
          if (busy) return;
          if (nativeEvent.event === "copy") void run(async () => {
            await Clipboard.setStringAsync(endpoint.url);
            return "Copied server URL.";
          });
          if (nativeEvent.event === "stop" && canStop) void run(async () => {
            const result = await server.stop();
            return result.status === "refused" ? stopRefusalText(result.reason) : "Server stopped.";
          });
        }}
      >
        <Pressable accessibilityRole="button" accessibilityLabel={`${gt("More actions")} · ${endpoint.port}`} className="size-12 items-center justify-center">
          <SymbolView name="ellipsis" size={18} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      </Menu>
    </>
  );
}

function ServerGroup({ group, ...actions }: ServerActions & { group: RunningServerGroup }) {
  const { environmentId, threadId } = actions.target;
  const { sessionId, rows } = group;
  const [open, setOpen] = useState(group.isCurrent);
  const gt = useGT();
  const navigation = useNavigation();
  const session = useSessionRow(solus.sessionList, threadKey(environmentId, sessionId ?? ""));
  const title = session?.title;
  const expandable = rows.length > 1 || (group.isCurrent && !!title);

  return (
    <View className="rounded-xl bg-secondary pl-2">
      <View className="flex-row items-center">
        {sessionId && title ? (
          <Pressable accessibilityRole="link" className="min-h-12 flex-1 flex-row items-center gap-1 pl-2 active:opacity-70"
            onPress={() => {
              if (sessionId === threadId) navigation.goBack();
              else navigation.dispatch(StackActions.replace("Thread", { environmentId, threadId: sessionId }));
            }}>
            <AppText className="shrink font-t3-medium" numberOfLines={1}>{title}</AppText>
            <SymbolView name="arrow.up.right" size={12} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        ) : null}
        {expandable ? (
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
            accessibilityLabel={rows.length === 1 ? rows[0].label : undefined}
            className={`min-h-12 flex-row items-center gap-2 pr-4 active:opacity-70 ${title ? "pl-4" : "flex-1 pl-2"}`}>
            {!title ? <AppText className="flex-1 font-t3-medium" numberOfLines={1}>{runningServerLabel(rows[0])}</AppText> : null}
            {rows.length > 1 ? <AppText className="text-foreground-muted">{gt("{count} ports", { count: rows.length })}</AppText> : null}
            <SymbolView name={open ? "chevron.down" : "chevron.right"} size={14} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        ) : <ServerPort {...actions} row={rows[0]} compact={!!title} />}
      </View>
      {expandable && open ? rows.map((row) => (
        <View className="ml-2 flex-row items-center border-t border-input-border" key={JSON.stringify([row.server.serverId, row.endpoint.endpointId])}>
          <ServerPort {...actions} row={row} compact={false} />
        </View>
      )) : null}
    </View>
  );
}

function RunningServerList({ target, store, rows, isEmpty, otherCount, isShowingOther, onToggleOther, onEditUrls }: {
  target: Target;
  store: RunningServersController;
  rows: readonly RunningServersRow[];
  isEmpty: boolean;
  otherCount: number;
  isShowingOther: boolean;
  onToggleOther: () => void;
  onEditUrls?: () => void;
}) {
  const { environmentId } = target;
  const gt = useGT();
  const mayStop = useListened(solus.connections.changes, () => solus.connections.may(environmentId, "host.admin"));
  const groups = groupRunningServers(rows, target.threadId);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try { setMessage(await action() ?? null); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  return (
    <>
      {store.status === "loading" ? (
        <ContentStatus loading detail="Finding running servers…" />
      ) : null}
      {store.status === "error" ? (
        <>
          <AppText accessibilityRole="alert">{store.error}</AppText>
          <Button label="Retry" onPress={() => store.retry()} />
        </>
      ) : null}
      {isEmpty ? (
        <EmptyState
          variant="plain"
          title="No running servers"
          detail="Start a server in a session folder or add a URL to watch."
          actionLabel="Server URLs"
          onAction={onEditUrls}
        />
      ) : null}
      {message ? <AppText accessibilityLiveRegion="polite">{message}</AppText> : null}
      {(expanded ? groups : groups.slice(0, shownByDefault)).map((group) => (
        <ServerGroup key={group.key} group={group} target={target} busy={busy} mayStop={mayStop} run={run} />
      ))}
      {groups.length > shownByDefault ? (
        <Button label={expanded ? "Show less" : `Show ${groups.length - shownByDefault} more`} onPress={() => setExpanded(!expanded)} />
      ) : null}
      {otherCount ? (
        <Button label={isShowingOther ? gt("Back to this session") : gt("{count} in other checkouts", { count: otherCount })} onPress={() => {
          onToggleOther();
          setExpanded(false);
        }} />
      ) : null}
    </>
  );
}

function ServerUrlsForm({ store, path, saving, onSaving, onSaved }: {
  store: RunningServersController;
  path: string;
  saving: boolean;
  onSaving: (saving: boolean) => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void store.configuredUrls(path).then(
      (urls) => { if (active) setValue(urls.join("\n")); },
      (cause) => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); },
    );
    return () => { active = false; };
  }, [store, path, attempt]);

  async function save() {
    if (value === null) return;
    onSaving(true);
    setError(null);
    try { await store.configureUrls(path, serverUrlsFromText(value)); onSaved(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { onSaving(false); }
  }

  return (
    <>
      <AppText className="text-foreground-muted">Enter one local HTTP or HTTPS URL per line.</AppText>
      {error ? <AppText accessibilityRole="alert">{error}</AppText> : null}
      {value === null ? error ? <Button label="Retry" onPress={() => { setError(null); setAttempt(attempt + 1); }} /> : <AppActivityIndicator accessibilityLabel="Loading server URLs" /> : (
        <>
          <AppTextInput accessibilityLabel="Server URLs" value={value} onChangeText={setValue} editable={!saving}
            multiline autoCapitalize="none" autoCorrect={false} className="min-h-28 rounded-xl bg-secondary p-3" />
          <Button label="Save" tone="primary" loading={saving} onPress={() => void save()} />
        </>
      )}
    </>
  );
}
