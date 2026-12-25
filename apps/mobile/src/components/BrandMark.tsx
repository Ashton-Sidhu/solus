import { Image } from "expo-image";
import { View } from "react-native";

import { AppText as Text } from "./ui/AppText";

export function BrandMark() {
  return (
    <View className="flex-row items-center gap-3">
      <Image
        source={require("../../assets/solus-icon.png")}
        accessibilityIgnoresInvertColors
        style={{ width: 32, height: 32, borderRadius: 10 }}
      />
      <Text className="text-lg font-t3-bold tracking-[-0.4px] text-foreground">Solus</Text>
    </View>
  );
}
