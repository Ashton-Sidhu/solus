import { WaitingForEditor } from "./RequestActionButton";
import { chosenFieldName, defaultSaveName, saveNameProblem } from "@solus/client-core/secret-vault";
import {
  SECRET_PLACEHOLDER,
  secretAnswer,
  secretPrivacyNote,
  secretRequestLink,
  secretRequestPrompts,
  type SecretAnswerValue,
  type SecretField,
  type SecretRequestPrompt,
} from "@solus/contracts/secret-request";
import { requestExpiryText } from "@solus/contracts/types";
import type { VaultItem } from "@solus/contracts/vault-items";
import { Button } from "../../../src/components/ui/Button";
import { AppTextInput } from "../../../src/components/ui/AppText";
import { SecretTextInput } from "../../../src/components/ui/SecretTextInput";
import type { SecretTextInputHandle } from "../../../src/components/ui/SecretTextInput.types";
import { ThemedSwitch } from "../../../src/components/ui/ThemedSwitch";
import { VaultChoiceSheet } from "../../../src/solus/VaultChoiceSheet";
import { useVault } from "../../../src/solus/vault";
import {
  appSecretLine,
  chooseItem,
  isSecretCardReady,
  pickerLabel,
  withSuggestedItems,
} from "../../../src/solus/vault-settings";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { useApp } from "../../app/app-context";
import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import type { PendingQuestion } from "../conversation/lib/transcript-model";

export interface PendingSecretCardProps {
  readonly request: PendingQuestion;
  /** The host of the session: its vault gives the items of the picker. */
  readonly hostId: string;
  readonly responding: boolean;
  /** False for a reader who may only view the session: an editor answers. */
  readonly mayDrive: boolean;
  /** One answer per secret, null for each declined one. */
  readonly onSubmit: (values: (SecretAnswerValue | null)[]) => Promise<void>;
}

const NO_ITEMS: readonly VaultItem[] = [];
const TYPED = "typed";

/**
 * The private card of `request_secret` (docs/plans/webhooks.md §3.6): one field
 * per secret; the user saves or declines each one. A `file` secret is saved where
 * the agent's commands can read it, and the card says so. The values live only in this
 * card's state. They never go to the composer's draft or the transcript, and
 * they go to the host once. Keyed by the request, so the next card starts empty.
 * For the machine owner the card also offers the host's vault
 * (docs/plans/password-vault.md §6): pick an item, or save a typed value as one.
 */
export function PendingSecretCard(props: PendingSecretCardProps) {
  const prompts = secretRequestPrompts(props.request);
  // Only a card that may use the vault reads it.
  return prompts.some((prompt) => prompt.vault) ? (
    <VaultSecretCard {...props} prompts={prompts} />
  ) : (
    <SecretCard {...props} prompts={prompts} items={NO_ITEMS} isVaultRead />
  );
}

function VaultSecretCard(props: PendingSecretCardProps & { readonly prompts: SecretRequestPrompt[] }) {
  const vault = useVault(props.hostId, props.request.expired === undefined);
  return (
    <SecretCard
      {...props}
      items={vault.data?.items ?? NO_ITEMS}
      isVaultRead={vault.data !== undefined}
    />
  );
}

type OpenPicker = { readonly index: number; readonly kind: "item" | "field" } | null;

function SecretCard(
  props: PendingSecretCardProps & {
    readonly prompts: SecretRequestPrompt[];
    readonly items: readonly VaultItem[];
    readonly isVaultRead: boolean;
  },
) {
  const app = useApp();
  const { prompts, items } = props;
  const isGroup = prompts.length > 1;
  const [fields, setFields] = useState<SecretField[]>(() =>
    prompts.map(() => ({ value: "", isDeclined: false })),
  );
  const [picker, setPicker] = useState<OpenPicker>(null);
  const inputs = useRef<Array<SecretTextInputHandle | null>>([]);
  const [inputGeneration, resetInputs] = useState(0);
  const submitting = useRef(false);
  const hasSuggested = useRef(false);
  const canRespond = props.request.expired === undefined;
  const disabled = !canRespond || props.responding || !props.mayDrive;
  const isReady = isSecretCardReady(fields, items);

  // The item the agent named is picked once, when the list comes, unless the person started typing.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the vault list arrives after the card mounts
  useEffect(() => {
    if (hasSuggested.current || !props.isVaultRead) return;
    hasSuggested.current = true;
    setFields((current) => withSuggestedItems(current, prompts, items));
  }, [props.isVaultRead, items]);

  const changeField = (index: number, change: (field: SecretField) => SecretField) => {
    setFields((current) => current.map((field, at) => (at === index ? change(field) : field)));
  };
  const send = async (values: (SecretAnswerValue | null)[]) => {
    if (disabled || submitting.current) return;
    submitting.current = true;
    setFields(current => current.map(field => ({ ...field, value: "" })));
    resetInputs(generation => generation + 1);
    try {
      await props.onSubmit(values);
    } finally {
      submitting.current = false;
    }
  };

  const pickerField = picker ? fields[picker.index] : undefined;
  const pickerItem = pickerField?.item ? items.find((item) => item.id === pickerField.item?.id) : undefined;

  return (
    <View
      className="overflow-hidden gap-3 rounded-[20px] border border-border bg-card-alt p-4"
    >
      {isGroup && <Text className="font-t3-bold text-base text-foreground">{prompts.length} secrets requested</Text>}
      <ScrollView
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-4 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        style={{ flexShrink: 1 }}
      >
        {props.request.expired ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            {requestExpiryText(props.request.expired)}
          </Text>
        ) : null}
        {prompts.map((prompt, index) => {
          const field = fields[index];
          if (!field) return null;
          const next = fields.findIndex((candidate, i) => i > index && !candidate.isDeclined && !candidate.item);
          const isFile = prompt.delivery === "file";
          const link = secretRequestLink(prompt);
          const appLine = appSecretLine(prompt);
          const chosen = field.item ? items.find((item) => item.id === field.item?.id) : undefined;
          const offersVault = prompt.vault && items.length > 0;
          const saveProblem = field.saveAs ? saveNameProblem(items, field.saveAs.name) : null;
          return (
            <View key={index} className="gap-2">
              <View className="gap-1">
                <Text className="font-t3-bold text-base text-foreground">{prompt.name}</Text>
                <Text selectable className="font-sans text-sm leading-5 text-foreground-muted">{prompt.reason}</Text>
                {appLine ? (
                  <View className="flex-row items-center gap-1.5">
                    <SymbolView name="square.grid.2x2" size={12} tintColorClassName={"accent-icon-subtle"} type="monochrome" />
                    <Text className="flex-1 font-sans text-xs text-foreground-muted">{appLine}</Text>
                  </View>
                ) : null}
              </View>
              {link ? (
                <View className="gap-1.5">
                  <Button
                    label={`Open ${link.host}`}
                    tone="secondary"
                    fullWidth
                    onPress={() => void app.platform.openBrowser(link.href)}
                  />
                  {prompt.url ? (
                    <Text selectable className="font-mono text-xs text-foreground-muted">{link.href}</Text>
                  ) : null}
                </View>
              ) : null}
              {!canRespond ? null : field.isDeclined ? (
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="flex-1 font-sans text-xs text-foreground-muted">
                    Declined. The agent does not get this secret.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Undo decline of ${prompt.name}`}
                    disabled={disabled}
                    hitSlop={8}
                    onPress={() => changeField(index, (current) => ({ ...current, isDeclined: false }))}
                    className="min-h-8 justify-center rounded-full px-3 active:opacity-70"
                  >
                    <Text className="font-t3-bold text-xs text-foreground-secondary">Undo</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  {offersVault ? (
                    <View className="flex-row flex-wrap items-center gap-2">
                      <PickerButton
                        icon="lock"
                        label={chosen ? pickerLabel(chosen) : "Type a value"}
                        accessibilityLabel={`Where the value of ${prompt.name} comes from`}
                        disabled={disabled}
                        onPress={() => setPicker({ index, kind: "item" })}
                      />
                      {chosen && chosen.fieldNames.length > 1 ? (
                        <PickerButton
                          label={chosenFieldName(chosen, field.item?.field) ?? ""}
                          accessibilityLabel={`Field of ${chosen.name}`}
                          disabled={disabled}
                          onPress={() => setPicker({ index, kind: "field" })}
                        />
                      ) : null}
                    </View>
                  ) : null}
                  {field.item ? null : (
                    <>
                      <SecretTextInput
                        key={inputGeneration}
                        onMount={handle => { inputs.current[index] = handle; }}
                        accessibilityLabel={`Value of ${prompt.name}`}
                        editable={!disabled}
                        placeholder={SECRET_PLACEHOLDER}
                        value={field.value}
                        onChangeText={value => changeField(index, (current) => ({ ...current, value }))}
                        returnKeyType={next >= 0 ? "next" : "done"}
                        onSubmitEditing={value => {
                          if (next >= 0) {
                            inputs.current[next]?.focus();
                            return;
                          }
                          const latest = fields.map((entry, i) => i === index ? { ...entry, value } : entry);
                          if (isSecretCardReady(latest, items)) void send(secretAnswer(latest));
                        }}
                      />
                      {prompt.vault && props.isVaultRead ? (
                        <View className="gap-2">
                          <SwitchLine
                            label="Save to vault"
                            value={!!field.saveAs}
                            disabled={disabled}
                            onValueChange={(save) =>
                              changeField(index, (current) => {
                                const { saveAs: _saveAs, ...rest } = current;
                                return save
                                  ? { ...rest, saveAs: { name: defaultSaveName(prompt), alwaysAllowAgents: false } }
                                  : rest;
                              })
                            }
                          />
                          {field.saveAs ? (
                            <>
                              <AppTextInput
                                accessibilityLabel={`Vault item name for ${prompt.name}`}
                                autoCapitalize="none"
                                autoCorrect={false}
                                editable={!disabled}
                                className="min-h-10 rounded-xl px-3 py-2"
                                value={field.saveAs.name}
                                onChangeText={(name) =>
                                  changeField(index, (current) =>
                                    current.saveAs ? { ...current, saveAs: { ...current.saveAs, name } } : current,
                                  )
                                }
                              />
                              {saveProblem ? (
                                <Text accessibilityRole="alert" className="font-sans text-xs text-danger-foreground">
                                  {saveProblem}
                                </Text>
                              ) : null}
                              <SwitchLine
                                label="Always allow agents"
                                value={field.saveAs.alwaysAllowAgents}
                                disabled={disabled}
                                onValueChange={(alwaysAllowAgents) =>
                                  changeField(index, (current) =>
                                    current.saveAs
                                      ? { ...current, saveAs: { ...current.saveAs, alwaysAllowAgents } }
                                      : current,
                                  )
                                }
                              />
                            </>
                          ) : null}
                        </View>
                      ) : null}
                    </>
                  )}
                  <View className="flex-row items-center gap-2">
                    <View className="min-w-0 flex-1 flex-row items-start gap-1.5">
                      <SymbolView name={isFile ? "terminal" : "lock"} size={12} tintColorClassName={"accent-icon-subtle"} type="monochrome" />
                      <Text className="flex-1 font-sans text-xs text-foreground-muted">{secretPrivacyNote(prompt)}</Text>
                    </View>
                    {isGroup ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Decline ${prompt.name}`}
                        disabled={disabled}
                        hitSlop={8}
                        onPress={() => {
                          changeField(index, (current) => ({ ...current, isDeclined: true, value: "" }));
                        }}
                        className="min-h-8 justify-center rounded-full px-3 active:opacity-70"
                      >
                        <Text className="font-t3-bold text-xs text-foreground-secondary">Decline</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </>
              )}
            </View>
          );
        })}
      </ScrollView>
      {canRespond && !props.mayDrive ? <WaitingForEditor /> : null}
      {canRespond && props.mayDrive ? (
        <View className="gap-2">
          <Button
            label={fields.every((field) => field.item || field.isDeclined) && fields.some((field) => field.item) ? "Use item" : "Save securely"}
            tone="primary"
            fullWidth
            disabled={disabled || !isReady}
            onPress={() => void send(secretAnswer(fields))}
          />
          <View className="flex-row justify-end">
            <Button
              label={isGroup ? "Decline all" : "Decline"}
              tone="text"
              disabled={disabled}
              onPress={() => void send(fields.map(() => null))}
            />
          </View>
        </View>
      ) : null}
      {picker?.kind === "item" && pickerField ? (
        <VaultChoiceSheet
          title={prompts[picker.index]?.name ?? "Secret"}
          note="Pick a vault item, or type a value. The host reads the item; the phone never gets its value."
          choices={[
            { key: TYPED, label: "Type a value" },
            ...items.map((item) => ({ key: item.id, label: pickerLabel(item), description: item.fieldNames.join(", ") })),
          ]}
          selected={pickerField.item?.id ?? TYPED}
          onPick={(key) => changeField(picker.index, (current) => chooseItem(current, key === TYPED ? null : key))}
          onClose={() => setPicker(null)}
        />
      ) : null}
      {picker?.kind === "field" && pickerItem ? (
        <VaultChoiceSheet
          title={`Field of ${pickerItem.name}`}
          choices={pickerItem.fieldNames.map((name) => ({ key: name, label: name }))}
          selected={chosenFieldName(pickerItem, pickerField?.item?.field)}
          onPick={(name) =>
            changeField(picker.index, (current) =>
              current.item ? { ...current, item: { id: current.item.id, field: name } } : current,
            )
          }
          onClose={() => setPicker(null)}
        />
      ) : null}
    </View>
  );
}

function PickerButton(props: {
  readonly icon?: "lock";
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityValue={{ text: props.label }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="min-h-9 max-w-full flex-row items-center gap-1.5 overflow-hidden rounded-full border border-border px-3 active:opacity-70"
    >
      {props.icon ? (
        <SymbolView name={props.icon} size={12} tintColorClassName={"accent-icon-subtle"} type="monochrome" />
      ) : null}
      <Text numberOfLines={1} className="shrink font-sans text-sm text-foreground">{props.label}</Text>
      <SymbolView name="chevron.down" size={10} tintColorClassName={"accent-icon-subtle"} type="monochrome" />
    </Pressable>
  );
}

function SwitchLine(props: {
  readonly label: string;
  readonly value: boolean;
  readonly disabled: boolean;
  readonly onValueChange: (value: boolean) => void;
}) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="flex-1 font-sans text-sm text-foreground">{props.label}</Text>
      <ThemedSwitch
        accessibilityLabel={props.label}
        value={props.value}
        disabled={props.disabled}
        onValueChange={props.onValueChange}
      />
    </View>
  );
}
