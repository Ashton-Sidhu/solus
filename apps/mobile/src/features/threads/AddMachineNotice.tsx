import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

/** The kinds of a notice, as the prose callouts of desktop and web name them. */
export type AddMachineNoticeKind = "info" | "note" | "warning" | "error";

const LABELS = { info: "Info", note: "Note", warning: "Warning", error: "Error" } satisfies Record<AddMachineNoticeKind, string>;

/**
 * A notice on the Add machine sheet: a rule in the kind's colour above, a label,
 * and the text, as a prose callout draws it on desktop and web. No side bar.
 * On a phone the text wraps: there is no pointer to show a cut line in full.
 */
export function AddMachineNotice(props: { readonly kind: AddMachineNoticeKind; readonly text: string }) {
  const isAlert = props.kind === "warning" || props.kind === "error";
  return (
    <View
      accessibilityRole={isAlert ? "alert" : undefined}
      accessibilityLiveRegion={isAlert ? "polite" : undefined}
      className={
        props.kind === "error"
          ? "gap-1 border-t border-danger-border pt-2.5"
          : props.kind === "warning"
            ? "gap-1 border-t border-warning-border pt-2.5"
            : "gap-1 border-t border-border pt-2.5"
      }
    >
      <Text
        className={
          props.kind === "error"
            ? "font-mono text-[11px] uppercase tracking-[1px] text-danger-foreground"
            : props.kind === "warning"
              ? "font-mono text-[11px] uppercase tracking-[1px] text-warning-foreground"
              : "font-mono text-[11px] uppercase tracking-[1px] text-foreground-muted"
        }
      >
        {LABELS[props.kind]}
      </Text>
      <Text selectable className="font-sans text-sm leading-5 text-foreground">
        {props.text}
      </Text>
    </View>
  );
}
