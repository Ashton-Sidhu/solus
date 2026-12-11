import type { CheckoutStatus } from "@solus-mobile/features/git/checkout-git";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { msg } from "gt-react-native";
import type { ComponentProps } from "react";
import { View } from "react-native";
import { Button } from "../../../components/ui/Button";
import type { MessageResolver } from "../../../i18n/messages";

export function SheetActionButton(props: {
  readonly icon: ComponentProps<typeof SymbolView>["name"];
  readonly label: string;
  readonly disabled?: boolean;
  readonly tone?: "primary" | "secondary" | "danger";
  readonly onPress: () => void;
}) {
  return (
    <View className="flex-1">
      <Button {...props} fullWidth />
    </View>
  );
}

export function menuItemIconName(
  icon: "commit" | "push" | "pr",
): ComponentProps<typeof SymbolView>["name"] {
  if (icon === "commit") return "checkmark.circle";
  if (icon === "push") return "arrow.up.circle";
  return "arrow.up.right.circle";
}

export function statusSummary(
  gitStatus: CheckoutStatus | null,
  resolve: MessageResolver,
  branchPullRequestDismissed = false,
): string {
  if (!gitStatus) {
    return resolve(msg("Loading branch status\u2026"));
  }

  if (!gitStatus.isRepo) {
    return resolve(msg("Not a git repository"));
  }

  const parts: string[] = [];
  if (gitStatus.hasWorkingTreeChanges) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} file changed} other {{count} files changed}}", {
          count: gitStatus.workingTree.files.length,
        }),
      ),
    );
  } else {
    parts.push(resolve(msg("Clean", { $context: "git working tree has no changes" })));
  }
  if (gitStatus.aheadCount > 0) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} ahead} other {{count} ahead}}", {
          count: gitStatus.aheadCount,
        }),
      ),
    );
  }
  if (gitStatus.behindCount > 0) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} behind} other {{count} behind}}", {
          count: gitStatus.behindCount,
        }),
      ),
    );
  }
  if (!branchPullRequestDismissed && gitStatus.pr) {
    parts.push(
      resolve(
        msg(
          "{term, select, mr {MR #{number} open} cr {change request #{number} open} other {PR #{number} open}}",
          { term: "pr", number: gitStatus.pr.number },
        ),
      ),
    );
  }

  return parts.join(" \u00b7 ");
}
