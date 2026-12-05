export interface SecretTextInputHandle {
  readonly focus: () => void;
}

export interface SecretTextInputProps {
  readonly accessibilityLabel: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onSubmitEditing: (value: string) => void;
  readonly editable: boolean;
  readonly secret?: boolean;
  readonly returnKeyType?: "next" | "done";
  readonly onMount?: (handle: SecretTextInputHandle | null) => void;
}
