import { requireNativeView, requireOptionalNativeModule } from "expo";
import { Platform, View, type ViewProps } from "react-native";

const controls = requireOptionalNativeModule<{
  readonly ViewPrototypes?: { readonly T3NativeControls_HtmlPreview?: unknown };
}>("T3NativeControls");

export const HtmlPreviewView =
  Platform.OS === "ios" && controls?.ViewPrototypes?.T3NativeControls_HtmlPreview
    ? requireNativeView<ViewProps>("T3NativeControls", "HtmlPreview")
    : View;
