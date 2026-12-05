import type { CustomType, HybridObject } from "react-native-nitro-modules";

type SourceText = CustomType<string, "SourceText", { include: "SourceText.hpp" }>;

export interface T3Highlights extends HybridObject<{ ios: "c++"; android: "c++" }> {
  tokenize(source: SourceText, language: number): ArrayBuffer | undefined;
}
