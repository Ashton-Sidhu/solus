import { saveNameProblem, applySuggestedItems } from "@solus/client-core/secret-vault";
import { canSubmitSecrets, type SecretField, type SecretRequestPrompt } from "@solus/contracts/secret-request";
import {
  sameVaultItemName,
  type OnePasswordItemSummary,
  type VaultItem,
  type VaultItemSaveRequest,
  type VaultOnePasswordState,
  type VaultProtection,
} from "@solus/contracts/vault-items";

/**
 * The rules of the vault on the phone and tablet (docs/plans/password-vault.md
 * §9, §10): the Settings → Vault page and the `request_secret` card. The card
 * rules that desktop and web share are in `@solus/client-core/secret-vault`.
 */

/** A revealed value hides after this time. It is kept only in the component state. */
export const REVEAL_MS = 30_000;

/** The error the host gives a person who is not the machine owner. */
export function isVaultRefusal(error: string): boolean {
  return /only the owner of this machine/i.test(error);
}

/** The line about what keeps the saved values on the host (§4.2). `file` is a warning. */
export function protectionLine(protection: VaultProtection): { text: string; isWarning: boolean } {
  switch (protection) {
    case "app":
      return { text: "Key protection: the Solus app encrypts the values with the system keychain.", isWarning: false };
    case "keychain":
      return { text: "Key protection: the macOS keychain of the host.", isWarning: false };
    case "libsecret":
      return { text: "Key protection: the Secret Service (libsecret) of the host.", isWarning: false };
    case "file":
      return {
        text: "Key protection: file only. The values are in a private file on the host, with no encryption.",
        isWarning: true,
      };
  }
}

/** The 1Password line. Not connected is an option, not an error. */
export function onePasswordLine(state: VaultOnePasswordState): string {
  if (state.status === "not-connected") return "Not connected. Connect a service account to link 1Password items.";
  const how = state.mode === "service-account" ? "a service account" : "the 1Password app";
  const account = state.account ? ` · ${state.account}` : "";
  if (state.status === "connected") return `Connected with ${how}${account}`;
  return `1Password does not answer: ${state.reason}`;
}

/** The line under a 1Password item in the link picker. */
export function onePasswordItemLine(summary: OnePasswordItemSummary): string {
  return [summary.vaultName, summary.category, summary.website, summary.linkedItemId ? "Linked" : null]
    .filter(Boolean)
    .join(" · ");
}

/** The apps that bind an item, each once. */
export function usedByLine(item: Pick<VaultItem, "usedBy">): string | null {
  if (!item.usedBy.length) return null;
  const apps = [...new Set(item.usedBy.map((use) => use.appName))];
  return `Used by ${apps.join(", ")}`;
}

/** The line under an item in the list: its kind, its field names, and the apps that use it. */
export function itemDetail(item: VaultItem): string {
  return [
    item.kind === "linked" ? "1Password" : "Saved",
    item.fieldNames.join(", "),
    usedByLine(item),
  ]
    .filter(Boolean)
    .join(" · ");
}

// ─── Add and edit ───

export interface VaultFieldDraft {
  /** A stable key for the row; never sent. */
  readonly key: string;
  readonly name: string;
  readonly value: string;
}

export interface VaultItemDraft {
  readonly name: string;
  readonly fields: readonly VaultFieldDraft[];
  readonly alwaysAllowAgents: boolean;
}

let nextFieldKey = 0;
export function fieldDraft(name = ""): VaultFieldDraft {
  nextFieldKey += 1;
  return { key: `field-${nextFieldKey}`, name, value: "" };
}

/** A new item starts with one field. An item that is edited starts with its field names and no values. */
export function itemDraft(item: VaultItem | null): VaultItemDraft {
  if (!item) return { name: "", fields: [fieldDraft("credential")], alwaysAllowAgents: false };
  return {
    name: item.name,
    fields: item.kind === "saved" ? item.fieldNames.map((name) => fieldDraft(name)) : [],
    alwaysAllowAgents: item.alwaysAllowAgents,
  };
}

/**
 * The save request of a draft, or why it cannot be saved. On an edit, empty
 * values keep the fields as they are. The host replaces all values at once, so
 * a changed field list or one typed value needs a value in each field.
 */
export function itemSaveRequest(
  draft: VaultItemDraft,
  item: VaultItem | null,
  items: readonly VaultItem[],
): { request: VaultItemSaveRequest } | { problem: string } {
  const name = draft.name.trim();
  if (!name) return { problem: "Give the item a name." };
  if (items.some((other) => other.id !== item?.id && sameVaultItemName(other.name, name)))
    return { problem: "The vault has an item with this name." };
  const base: VaultItemSaveRequest = item
    ? { id: item.id, name, alwaysAllowAgents: draft.alwaysAllowAgents }
    : { name, alwaysAllowAgents: draft.alwaysAllowAgents };
  if (item?.kind === "linked") return { request: base };

  const fields = draft.fields.map((field) => ({ name: field.name.trim(), value: field.value }));
  const names = fields.map((field) => field.name);
  const keepsValues =
    item !== null &&
    fields.every((field) => field.value === "") &&
    names.length === item.fieldNames.length &&
    names.every((field, index) => field === item.fieldNames[index]);
  if (keepsValues) return { request: base };

  if (!fields.length) return { problem: "Add a field." };
  if (fields.some((field) => !field.name)) return { problem: "Give each field a name." };
  if (new Set(names.map((field) => field.toLowerCase())).size !== names.length)
    return { problem: "Two fields have the same name." };
  if (fields.some((field) => !field.value))
    return {
      problem: item
        ? "Type a value in each field, or leave all values empty to keep them."
        : "Type a value in each field.",
    };
  return { request: { ...base, fields } };
}

// ─── The request_secret card ───

/** The card can be sent: each secret is ready, and each name to save is free. */
export function isSecretCardReady(fields: readonly SecretField[], items: readonly VaultItem[]): boolean {
  return (
    canSubmitSecrets([...fields]) &&
    fields.every(
      (field) => !field.saveAs || field.item || field.isDeclined || !saveNameProblem(items, field.saveAs.name),
    )
  );
}

/** The fields with the item that the agent named picked, for each field the person has not touched. */
export function withSuggestedItems(
  fields: readonly SecretField[],
  prompts: readonly SecretRequestPrompt[],
  items: readonly VaultItem[],
): SecretField[] {
  const copy = fields.map((field) => ({ ...field }));
  applySuggestedItems(copy, prompts, items);
  return copy;
}

/** A field after a pick in the picker: an item replaces a typed value, and keeps none of it. */
export function chooseItem(field: SecretField, itemId: string | null): SecretField {
  if (itemId === null) return { value: field.value, isDeclined: field.isDeclined, ...(field.saveAs ? { saveAs: field.saveAs } : {}) };
  return { value: "", isDeclined: field.isDeclined, item: { id: itemId } };
}

/** The label of an item in the card's picker. */
export function pickerLabel(item: Pick<VaultItem, "name" | "kind">): string {
  return item.kind === "linked" ? `${item.name} (1Password)` : item.name;
}

/** The line that says which app and secret a value is for (`delivery: "app"`, §7.2). */
export function appSecretLine(prompt: Pick<SecretRequestPrompt, "app">): string | null {
  return prompt.app ? `${prompt.app.appName} wants a value for ${prompt.app.secret}` : null;
}

// ─── Import ───

/** A larger file is not read: an export of passwords is far smaller. */
export const IMPORT_FILE_MAX_BYTES = 50 * 1024 * 1024;

/** Each item is chosen at first, except an archived one. */
export function initialImportSelection(items: readonly { archived: boolean }[]): Set<number> {
  return new Set(items.flatMap((item, index) => (item.archived ? [] : [index])));
}

/** What an import did. A name that was taken got a number. */
export function importResultLine(imported: number, renamed: number): string {
  const items = imported === 1 ? "1 item" : `${imported} items`;
  if (!renamed) return `Imported ${items}.`;
  return `Imported ${items}. ${renamed === 1 ? "1 name was" : `${renamed} names were`} taken, so ${renamed === 1 ? "it got" : "they got"} a number.`;
}
