import { useNavigation } from "@react-navigation/native";

import { useOpenThreadInspector } from "../threads/thread-inspector-navigation";

export function useOpenLocalPreview() {
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  return (source: { readonly environmentId: string; readonly threadId: string }, url: string) => {
    if (openInspector(source, { type: "localPreview", ...source, url })) return;
    navigation.navigate("ThreadLocalPreview", { environmentId: source.environmentId, url });
  };
}
