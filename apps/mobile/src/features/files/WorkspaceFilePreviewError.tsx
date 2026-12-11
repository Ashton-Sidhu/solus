import { useGT } from "gt-react-native";
import { View } from "react-native";

import { EmptyState } from "../../components/ui/EmptyState";

export function WorkspaceFilePreviewError(props: { readonly onRetry: () => void }) {
  const gt = useGT();
  return (
    <View className="flex-1 items-center justify-center bg-sheet px-6">
      <EmptyState
        title={gt("Preview unavailable")}
        detail={gt("This file may be missing, unsupported, or unavailable on this environment.")}
        actionLabel={gt("Try again")}
        onAction={props.onRetry}
      />
    </View>
  );
}
