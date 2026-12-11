import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import type { DevicePreferenceField } from "@solus-mobile/features/preferences/device-preferences";
import { savedViewNameError } from "@solus-mobile/lib/client/savedViews";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Alert } from "react-native";

import { prompt as showTextInputDialog } from "../../../components/ui/Dialog";
import type { MenuProps } from "../../../components/ui/Menu.types";
import { uuidv4 } from "../../../lib/uuid";
import { solus } from "../../../runtime";
import { ListFilterMenu } from "./ListFilterMenu";

interface SavedViewIdentity {
  readonly id: string;
  readonly name: string;
}
const EMPTY_SAVED_VIEWS: ReadonlyArray<never> = [];

export function SavedViewsMenu<Scope extends object>({
  field,
  list,
  suggestedName,
  scope,
  matches,
  onApply,
}: {
  field: DevicePreferenceField<ReadonlyArray<Scope & SavedViewIdentity>>;
  list: "pullRequest" | "issue";
  suggestedName: string;
  scope: Scope;
  matches: (view: Scope, scope: Scope) => boolean;
  onApply: (view: Scope & SavedViewIdentity) => Promise<void> | void;
}) {
  type View = Scope & SavedViewIdentity;
  const gt = useGT();
  const messages = useMessages();
  const views: ReadonlyArray<View> =
    useDevicePreference(solus.devicePreferences, field) ?? EMPTY_SAVED_VIEWS;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selectedView =
    views.find((view) => view.id === selectedId) ?? views.find((view) => matches(view, scope));
  if (selectedId === null && selectedView) setSelectedId(selectedView.id);
  const modified = selectedView !== undefined && !matches(selectedView, scope);

  async function applyView(view: View) {
    setBusy(true);
    try {
      await onApply(view);
      setSelectedId(view.id);
    } catch {
      Alert.alert(
        gt(
          "{list, select, pullRequest {Could not apply PR view} other {Could not apply issue view}}",
          {
            list,
          },
        ),
        gt("The device could not save your filters. Try again."),
      );
    }
    setBusy(false);
  }

  function persist(transform: (current: ReadonlyArray<View>) => ReadonlyArray<View>) {
    solus.devicePreferences.set(
      field,
      transform(solus.devicePreferences.get(field) ?? EMPTY_SAVED_VIEWS),
    );
  }

  function editName(view?: View) {
    showTextInputDialog({
      title: view
        ? gt("{list, select, pullRequest {Rename PR view} other {Rename issue view}}", { list })
        : gt("{list, select, pullRequest {Save PR view} other {Save issue view}}", { list }),
      initialValue: view?.name ?? suggestedName,
      confirmText: gt("Save"),
      onConfirm: (value) => {
        const error = savedViewNameError(value, views, view?.id, messages);
        if (error) {
          Alert.alert(gt("Could not save view"), error);
          return;
        }
        const id = view?.id ?? uuidv4();
        const name = value.trim();
        persist((current) =>
          view
            ? current.map((item) => (item.id === view.id ? { ...item, name } : item))
            : [...current, { ...scope, id, name }],
        );
        setSelectedId(id);
      },
    });
  }

  const actions: MenuProps["actions"] = [
    ...views.map((view) => ({
      id: `apply:${view.id}`,
      title: view.name,
      state: selectedView?.id === view.id && !modified ? ("on" as const) : ("off" as const),
    })),
    { id: "save", title: gt("Save current view…") },
    ...(selectedView
      ? [
          ...(modified ? [{ id: "update", title: gt("Update saved view") }] : []),
          { id: "rename", title: gt("Rename view…") },
          { id: "delete", title: gt("Delete view"), attributes: { destructive: true } },
        ]
      : []),
  ];

  return (
    <ListFilterMenu
      label={
        selectedView
          ? `${selectedView.name}${modified ? " *" : ""}`
          : gt("Views", { $context: "saved filter views menu" })
      }
      active={selectedView !== undefined}
      accessibilityLabel={gt(
        "{list, select, pullRequest {Saved pull request views} other {Saved issue views}}",
        { list },
      )}
      actions={actions.map((action) => ({
        ...action,
        attributes: { ...action.attributes, disabled: busy },
      }))}
      onSelect={(id) => {
        if (busy) return;
        const view = views.find((item) => `apply:${item.id}` === id);
        if (view) {
          void applyView(view);
          return;
        }
        if (id === "save") editName();
        else if (id === "rename" && selectedView) editName(selectedView);
        else if (id === "update" && selectedView)
          persist((current) =>
            current.map((item) => (item.id === selectedView.id ? { ...item, ...scope } : item)),
          );
        else if (id === "delete" && selectedView) {
          persist((current) => current.filter((item) => item.id !== selectedView.id));
          setSelectedId(null);
        }
      }}
    />
  );
}
