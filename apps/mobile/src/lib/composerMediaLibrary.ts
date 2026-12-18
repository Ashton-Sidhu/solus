import type * as ImagePicker from "expo-image-picker";
import { Linking } from "react-native";
import { beginForegroundHandoff } from "./foreground-handoff";

export type ComposerMediaSource = "camera" | "library";

export async function openComposerMediaPicker(
  picker: Pick<
    typeof ImagePicker,
    "launchImageLibraryAsync" | "launchCameraAsync" | "getCameraPermissionsAsync" | "requestCameraPermissionsAsync"
  >,
  options: { source: ComposerMediaSource; allowVideos: boolean; selectionLimit: number },
): Promise<ImagePicker.ImagePickerResult | null> {
  const endHandoff = beginForegroundHandoff();
  try {
    if (options.source === "camera") {
      const current = await picker.getCameraPermissionsAsync();
      const permission = current.status === "undetermined" ? await picker.requestCameraPermissionsAsync() : current;
      if (!permission.granted) {
        try {
          await Linking.openSettings();
          return { canceled: true, assets: null };
        } catch {
          return null;
        }
      }
      return await picker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
    }
    return await picker.launchImageLibraryAsync({
      mediaTypes: options.allowVideos ? ["images", "videos"] : ["images"],
      allowsMultipleSelection: true,
      selectionLimit: options.selectionLimit,
      base64: false,
      quality: 1,
      shouldDownloadFromNetwork: true,
    });
  } finally {
    endHandoff();
  }
}
