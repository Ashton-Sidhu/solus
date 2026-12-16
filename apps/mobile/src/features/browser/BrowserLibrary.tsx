import { useEffect, useState } from "react";
import { Alert, Keyboard, Modal, Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useListened } from "@solus-mobile/app/app-context";
import { ADDRESS_SUGGESTION_DELAY_MS } from "@solus/client-core/browser-address";
import type { BrowserPage } from "@solus/contracts/browser-types";
import {
  findInBrowser,
  pageBookmark,
  type BookmarkSources,
  type BookmarkImport,
  type LibraryAction,
  type LibraryCollection,
  type LibraryItem,
  type LibraryResult,
} from "@solus/contracts/browser-library";
import { solus } from "../../runtime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-11 justify-center px-2">
      <AppText className="font-medium">{label}</AppText>
    </Pressable>
  );
}

type Save = Extract<LibraryAction, { kind: "save" }>;

function BookmarkRow({
  item,
  change,
  onOpen,
  edit,
}: {
  item: LibraryItem;
  change: (action: LibraryAction) => void;
  onOpen: (url: string) => void;
  edit: (action: Save) => void;
}) {
  const { url, title, favorite, folder, description, collection } = item;
  return (
    <View className="flex-row items-center gap-2 py-2">
      <Pressable accessibilityRole="button" className="flex-1" onPress={() => onOpen(url)}>
        <AppText numberOfLines={1}>
          {favorite ? "★ " : ""}
          {title}
        </AppText>
        <AppText className="text-muted text-sm" numberOfLines={1}>
          {folder || collection} · {url}
        </AppText>
      </Pressable>
      {(collection === "project" || collection === "personal") && (
        <Action
          label="Edit"
          onPress={() =>
            edit({
              kind: "save",
              collection,
              url,
              title,
              favorite,
              folder,
              description,
              previous: { url, collection },
            })
          }
        />
      )}
      {collection !== "imported" && (
        <Action label="Remove" onPress={() => change({ kind: "remove", collection, url })} />
      )}
    </View>
  );
}

function BookmarkEditor({
  initial,
  project,
  onSave,
  cancel,
}: {
  initial: Save;
  project: boolean;
  onSave: (input: Save) => void;
  cancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      {(["title", "url", "folder", "description"] as const).map((field) => (
        <TextInput
          key={field}
          accessibilityLabel={field}
          placeholder={field}
          className="bg-subtle text-foreground my-2 rounded-xl p-3"
          autoCapitalize="none"
          value={draft[field]}
          onChangeText={(value) => setDraft({ ...draft, [field]: value })}
        />
      ))}
      <Action
        label={draft.favorite ? "★ Favorite" : "☆ Add to favorites"}
        onPress={() => setDraft({ ...draft, favorite: !draft.favorite })}
      />
      {project && (
        <Action
          label={"Collection · " + draft.collection}
          onPress={() =>
            setDraft({ ...draft, collection: draft.collection === "personal" ? "project" : "personal" })
          }
        />
      )}
      <Action label="Save bookmark" onPress={() => onSave(draft)} />
      <Action label="Cancel" onPress={cancel} />
    </ScrollView>
  );
}

function BookmarkImportControls({ hostId }: { hostId: string }) {
  const [sources, setSources] = useState<BookmarkSources>();
  async function importBookmarks(request: BookmarkImport) {
    try {
      const result = await solus.browser.bookmarks(hostId, request);
      setSources(result);
      if (result.imported !== undefined) Alert.alert("Bookmarks imported", String(result.imported));
    } catch (error) {
      Alert.alert("Could not import bookmarks", error instanceof Error ? error.message : "Check this host.");
    }
  }
  return (
    <>
      <Action label="Import and sync" onPress={() => void importBookmarks({ kind: "list" })} />
      {sources?.mirror && (
        <Action
          label={"Disconnect and remove " + sources.mirror.label}
          onPress={() => void importBookmarks({ kind: "disconnect" })}
        />
      )}
      {sources?.sources.map((source) => (
        <Action
          key={source.id}
          label={source.label}
          onPress={() =>
            Alert.alert("Import " + source.label, "Use bookmarks on this host.", [
              {
                text: "Copy once",
                onPress: () => void importBookmarks({ kind: "import", sourceId: source.id, mirror: false }),
              },
              {
                text: sources.mirror ? "Replace synced copy" : "Keep in sync",
                onPress: () => void importBookmarks({ kind: "import", sourceId: source.id, mirror: true }),
              },
              { text: "Cancel", style: "cancel" },
            ])
          }
        />
      ))}
      {sources?.warning && <AppText>{sources.warning}</AppText>}
    </>
  );
}

type LibraryLocation = {
  hostId: string;
  sessionId: string;
  page: BrowserPage | undefined | null;
};

function useLibrarySearch({
  hostId,
  sessionId,
  page,
  open,
  query,
  delayMs = 150,
  collection,
  offset = 0,
}: LibraryLocation & {
  open: boolean;
  query: string;
  delayMs?: number;
  collection?: LibraryCollection;
  offset?: number;
}) {
  const [result, setResult] = useState<LibraryResult>();
  const [message, setMessage] = useState("");
  const revision = useListened(solus.browser.changes, () => solus.browser.libraryRevision(hostId));
  const projectId = useListened(
    solus.threads.changes,
    () => solus.threads.thread(hostId, sessionId)?.record.projectId ?? undefined,
  );
  const projectRoot = page?.target.kind === "url" ? page.target.projectRoot : undefined;
  const profileId = page?.profileId;
  const scope = { projectId, projectRoot, profileId };

  useEffect(() => {
    setResult(undefined);
    if (!open) return;
    let active = true;
    setMessage("Loading…");
    const timer = setTimeout(
      () => {
        void solus.browser
          .library(hostId, {
            projectId,
            projectRoot,
            profileId,
            query: query.slice(0, 512),
            collection,
            offset,
            action: { kind: "list" },
          })
          .then((data) => {
            if (!active) return;
            setResult(data);
            setMessage(data.items.length ? "" : "No matching pages");
          })
          .catch((error: Error) => {
            if (active) setMessage(error.message);
          });
      },
      query ? delayMs : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [hostId, projectId, projectRoot, profileId, revision, open, query, delayMs, collection, offset]);

  return { scope, result, message, setMessage };
}

export function BrowserSuggestions({
  top,
  onOpen,
  ...location
}: LibraryLocation & {
  top: number;
  query: string;
  onOpen: (url: string) => void;
}) {
  const { result } = useLibrarySearch({ ...location, open: true, delayMs: ADDRESS_SUGGESTION_DELAY_MS });
  if (!result?.items.length) return null;

  return (
    <View className="absolute inset-x-0 bottom-0 z-30 items-center px-3" style={{ top }}>
      <Pressable accessible={false} className="absolute inset-0" onPress={Keyboard.dismiss} />
      <ScrollView
        className="max-h-64 w-full max-w-2xl grow-0 rounded-2xl border border-border bg-sheet-solid shadow-md shadow-black/20"
        keyboardShouldPersistTaps="handled"
      >
        {result.items.slice(0, 6).map((item) => (
          <Pressable
            key={item.collection + item.url}
            accessibilityRole="button"
            accessibilityLabel={item.collection === "history" ? `History, ${item.title}, ${item.url}` : undefined}
            className="min-h-11 justify-center px-3 py-2 active:bg-subtle"
            onPress={() => {
              Keyboard.dismiss();
              onOpen(item.url);
            }}
          >
            <AppText numberOfLines={1}>{item.title}</AppText>
            <View className="flex-row items-center gap-1.5">
              {item.collection === "history" && (
                <SymbolView name="clock.arrow.circlepath" size={14} tintColorClassName="accent-icon-muted" />
              )}
              <AppText numberOfLines={1} className="flex-1 text-sm text-muted">
                {item.collection !== "history" && `${item.collection} · `}{item.url}
              </AppText>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

export function BrowserLibrary({
  hostId,
  sessionId,
  page,
  open,
  onDismiss,
  onOpen,
}: LibraryLocation & {
  open: boolean;
  onDismiss: () => void;
  onOpen: (url: string) => void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const [draft, setDraft] = useState<Save>();
  const [query, setQuery] = useState("");
  const [collection, setCollection] = useState<LibraryCollection>();
  const [offset, setOffset] = useState(0);
  const { scope, result, message, setMessage } = useLibrarySearch({
    hostId, sessionId, page, open, query, collection, offset,
  });
  const { projectId } = scope;

  function change(action: LibraryAction) {
    void solus.browser
      .library(hostId, { ...scope, action })
      .then(() => {
        setOffset(0);
        if (action.kind === "save") {
          setDraft(undefined);
          setQuery("");
          setCollection(action.collection);
        }
      })
      .catch((error: Error) => Alert.alert("Could not update bookmarks", error.message));
  }

  function dismiss() {
    setDraft(undefined);
    onDismiss();
  }

  function find(backwards: boolean) {
    if (!page || !query) return;
    void solus.browser
      .interact(hostId, page.browserPageId, findInBrowser(query, backwards))
      .then((answer) => {
        if (answer.value === "true") dismiss();
        else setMessage(answer.message ?? "No match on this page");
      })
      .catch((error: Error) => setMessage(error.message));
  }

  const groups: LibraryCollection[] = projectId
    ? ["project", "personal", "imported", "history", "closed"]
    : ["personal", "imported", "history", "closed"];
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={dismiss}
    >
      <SafeAreaView
        style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"], paddingHorizontal: 16 }}
      >
        <View className="flex-row items-center justify-between">
          <AppText className="text-lg font-semibold">Bookmarks and history</AppText>
          <Action label="Done" onPress={dismiss} />
        </View>
        {draft ? (
          <BookmarkEditor
            initial={draft}
            project={!!projectId}
            onSave={change}
            cancel={() => setDraft(undefined)}
          />
        ) : (
          <>
            <TextInput
              className="bg-subtle text-foreground rounded-xl p-3"
              value={query}
              maxLength={512}
              placeholder="Search or find in page"
              onChangeText={(text) => {
                setQuery(text);
                setOffset(0);
              }}
            />
            <View className="flex-row flex-wrap">
              {page && query ? (
                <>
                  <Action label="Find previous" onPress={() => find(true)} />
                  <Action label="Find next" onPress={() => find(false)} />
                </>
              ) : page ? (
                <>
                  <Action
                    label="Save personal"
                    onPress={() =>
                      setDraft({ kind: "save", collection: "personal", ...pageBookmark(page.url, page.title) })
                    }
                  />
                  {projectId && (
                    <Action
                      label="Save to project"
                      onPress={() =>
                        setDraft({ kind: "save", collection: "project", ...pageBookmark(page.url, page.title) })
                      }
                    />
                  )}
                </>
              ) : null}
            </View>
            <View className="flex-row flex-wrap">
              {[undefined, ...groups].map((group) => (
                <Action
                  key={group ?? "all"}
                  label={(group === collection ? "✓ " : "") + (group ?? "All")}
                  onPress={() => {
                    setOffset(0);
                    setCollection(group);
                  }}
                />
              ))}
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
              {collection === "imported" && <BookmarkImportControls hostId={hostId} />}
              {message ? <AppText>{message}</AppText> : null}
              {result?.items.map((item) => (
                <BookmarkRow
                  key={item.collection + item.url}
                  item={item}
                  edit={setDraft}
                  change={change}
                  onOpen={(url) => {
                    dismiss();
                    onOpen(url);
                  }}
                />
              ))}
              {offset > 0 && <Action label="Previous" onPress={() => setOffset(offset - 40)} />}
              {result?.more && <Action label="Next" onPress={() => setOffset(offset + 40)} />}
              {(collection === "history" || collection === "closed") && (
                <Action
                  label="Clear history"
                  onPress={() =>
                    Alert.alert("Clear history and recently closed pages?", undefined, [
                      { text: "Cancel" },
                      { text: "Clear", style: "destructive", onPress: () => change({ kind: "clearHistory" }) },
                    ])
                  }
                />
              )}
            </ScrollView>
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
}
