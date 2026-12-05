import { secretAnswer, type SecretField, type SecretRequestPrompt } from "@solus/contracts/secret-request";
import type { VaultItem } from "@solus/contracts/vault-items";
import { describe, expect, it } from "vite-plus/test";
import {
  chooseItem,
  fieldDraft,
  importResultLine,
  initialImportSelection,
  isSecretCardReady,
  isVaultRefusal,
  itemDraft,
  itemSaveRequest,
  protectionLine,
  withSuggestedItems,
} from "./vault-settings";

function item(name: string, fieldNames: string[], kind: VaultItem["kind"] = "saved"): VaultItem {
  return { id: `id-${name}`, name, kind, fieldNames, alwaysAllowAgents: false, source: "manual", reference: null, usedBy: [], createdAt: 0, updatedAt: 0 };
}
const prompt = (fields: Partial<SecretRequestPrompt> = {}): SecretRequestPrompt => ({
  name: "Stripe key",
  reason: "To charge.",
  delivery: "ref",
  vault: true,
  ...fields,
});

describe("the request_secret card on the phone", () => {
  it("picks the item the agent named without changing the card's state in place", () => {
    const fields: SecretField[] = [{ value: "", isDeclined: false }, { value: "typed", isDeclined: false }];
    const next = withSuggestedItems(fields, [prompt({ item: "stripe" }), prompt({ item: "Stripe" })], [item("Stripe", ["credential"])]);
    expect(next.map((field) => field.item?.id ?? null)).toEqual(["id-Stripe", null]);
    // React state: the old fields stay as they were.
    expect(fields[0]?.item).toBeUndefined();
  });

  it("an item replaces a typed value and keeps none of it, so no value goes with an item", () => {
    const picked = chooseItem({ value: "typed", isDeclined: false, saveAs: { name: "X", alwaysAllowAgents: false } }, "id-Stripe");
    expect(picked).toEqual({ value: "", isDeclined: false, item: { id: "id-Stripe" } });
    expect(secretAnswer([picked])).toEqual([{ itemId: "id-Stripe" }]);
    expect(chooseItem(picked, null).item).toBeUndefined();
  });

  it("holds the send while a name to save is taken, because the host would skip that save", () => {
    const items = [item("OpenAI", ["credential"])];
    const taken: SecretField = { value: "x", isDeclined: false, saveAs: { name: "openai", alwaysAllowAgents: false } };
    expect(isSecretCardReady([taken], items)).toBe(false);
    expect(isSecretCardReady([{ ...taken, saveAs: { name: "OpenAI work", alwaysAllowAgents: true } }], items)).toBe(true);
    expect(isSecretCardReady([{ value: "", isDeclined: false, item: { id: "id-OpenAI" } }], items)).toBe(true);
  });
});

describe("Settings → Vault", () => {
  it("a new item needs a free name and a value in each field", () => {
    const items = [item("Stripe", ["credential"])];
    const draft = { ...itemDraft(null), name: "stripe" };
    expect(itemSaveRequest(draft, null, items)).toEqual({ problem: "The vault has an item with this name." });
    const [field] = draft.fields;
    const named = { ...draft, name: "GitHub", fields: [{ ...field!, value: "" }] };
    expect(itemSaveRequest(named, null, items)).toEqual({ problem: "Type a value in each field." });
    expect(itemSaveRequest({ ...named, fields: [{ ...field!, value: "ghp" }] }, null, items)).toEqual({
      request: { name: "GitHub", alwaysAllowAgents: false, fields: [{ name: "credential", value: "ghp" }] },
    });
  });

  it("an edit with empty values keeps the fields, because the host replaces all values at once", () => {
    const github = item("GitHub", ["username", "password"]);
    const draft = { ...itemDraft(github), alwaysAllowAgents: true };
    expect(itemSaveRequest(draft, github, [github])).toEqual({
      request: { id: "id-GitHub", name: "GitHub", alwaysAllowAgents: true },
    });
    // One typed value would drop the other field's value, so the card asks for each one.
    const [username, password] = draft.fields;
    const partial = { ...draft, fields: [{ ...username!, value: "me" }, password!] };
    expect(itemSaveRequest(partial, github, [github])).toHaveProperty("problem");
    const added = { ...draft, fields: [...draft.fields, fieldDraft("token")] };
    expect(itemSaveRequest(added, github, [github])).toHaveProperty("problem");
  });

  it("a linked item changes only its name and its agent setting", () => {
    const linked = item("Stripe", ["credential"], "linked");
    expect(itemDraft(linked).fields).toEqual([]);
    expect(itemSaveRequest({ ...itemDraft(linked), name: "Stripe live" }, linked, [linked])).toEqual({
      request: { id: "id-Stripe", name: "Stripe live", alwaysAllowAgents: false },
    });
  });

  it("names the owner refusal and warns about file-only protection", () => {
    expect(isVaultRefusal("Only the owner of this machine can use its vault.")).toBe(true);
    expect(isVaultRefusal("Reconnect to this host.")).toBe(false);
    expect(protectionLine("file").isWarning).toBe(true);
    expect(protectionLine("keychain").isWarning).toBe(false);
  });

  it("an import chooses each item that is not archived, and says what it did", () => {
    expect([...initialImportSelection([{ archived: false }, { archived: true }, { archived: false }])]).toEqual([0, 2]);
    expect(importResultLine(1, 0)).toBe("Imported 1 item.");
    expect(importResultLine(3, 2)).toBe("Imported 3 items. 2 names were taken, so they got a number.");
  });
});
