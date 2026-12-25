import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { z } from "zod";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { draftImageCanvas } from "../../lib/draftImageCanvas";
import { useUniwindTheme } from "../../lib/useUniwindTheme";

const canvasMessageSchema = z.union([
  z.object({ kind: z.enum(["loaded", "load-error", "label", "unchanged", "save-error"]) }),
  z.object({ kind: z.literal("history"), value: z.boolean() }),
  z.object({ kind: z.literal("saved"), value: z.string() }),
]);

function decodeCanvasMessage(data: string): z.infer<typeof canvasMessageSchema> | null {
  try {
    const parsed = canvasMessageSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const canvasSource = { html: draftImageCanvas };
const palette = ["#ef4444", "#f59e0b", "#22c55e", "#ffffff", "#000000"];
type PaintTool = "arrow" | "text" | "draw";
type Tool = PaintTool | "erase";

export function DraftImageEditor(props: {
  readonly name: string;
  readonly readImage: () => Promise<string>;
  readonly onSave: (pngBase64: string) => Promise<void>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const theme = useUniwindTheme();
  const canvas = useRef<WebView<object>>(null);
  const active = useRef(true);
  const requestedImage = useRef(false);
  const saving = useRef(false);
  const exportTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastPaintTool = useRef<PaintTool>("arrow");
  const [tool, setTool] = useState<Tool>("arrow");
  const [color, setColor] = useState(palette[0]);
  const [label, setLabel] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const tools: ReadonlyArray<{ id: Tool; name: string }> = [
    { id: "draw", name: gt("Draw") },
    { id: "arrow", name: gt("Arrow") },
    { id: "text", name: gt("Text") },
    { id: "erase", name: gt("Erase") },
  ];
  const colorNames = [gt("Red"), gt("Orange"), gt("Green"), gt("White"), gt("Black")];

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      clearTimeout(exportTimeout.current);
    };
  }, []);

  const command = (name: string, value = "") => {
    canvas.current?.injectJavaScript(
      `window.editImage(${JSON.stringify(name)}, ${JSON.stringify(value)}); true;`,
    );
  };
  const loadError = () => setError(gt("Could not load the image."));
  const load = async () => {
    if (requestedImage.current) return;
    requestedImage.current = true;
    try {
      const source = await props.readImage();
      if (active.current) command("load", source);
    } catch {
      if (active.current) loadError();
    }
  };
  const selectTool = (next: Tool) => {
    if (next !== "erase") lastPaintTool.current = next;
    setTool(next);
    command("tool", next);
  };
  const finishLabel = (value: string) => {
    command("label", value);
    setLabel(null);
  };
  const cancel = () => {
    if (saving.current) return;
    if (label !== null) finishLabel("");
    else props.onClose();
  };
  const endSave = () => {
    clearTimeout(exportTimeout.current);
    saving.current = false;
    setIsSaving(false);
  };
  const fail = (message: string) => {
    endSave();
    setError(message);
  };
  const saveError = gt("Could not save the edited image. Try again or cancel.");
  const save = () => {
    if (saving.current || !isReady) return;
    saving.current = true;
    setIsSaving(true);
    setError("");
    if (label !== null) finishLabel(label);
    exportTimeout.current = setTimeout(() => fail(saveError), 30_000);
    command("save");
  };
  const onCanvasMessage = async (data: string) => {
    const message = decodeCanvasMessage(data);
    if (!message) return;
    switch (message.kind) {
      case "loaded": setIsReady(true); break;
      case "load-error": loadError(); break;
      case "history": setCanUndo(message.value === true); break;
      case "label": setLabel(""); break;
      case "unchanged":
        if (saving.current) {
          endSave();
          props.onClose();
        }
        break;
      case "save-error":
        if (saving.current) fail(saveError);
        break;
      case "saved":
        if (!saving.current) break;
        clearTimeout(exportTimeout.current);
        try {
          await props.onSave(message.value);
          if (active.current) {
            endSave();
            props.onClose();
          }
        } catch (cause) {
          if (active.current) fail(cause instanceof Error ? cause.message : saveError);
        }
        break;
    }
  };

  return (
    <Modal visible presentationStyle="fullScreen" onRequestClose={cancel}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme["--color-screen"], paddingHorizontal: 12, paddingBottom: 8 }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View className="flex-row items-center justify-between gap-2 py-2">
            <Button label={gt("Cancel")} tone="text" size="compact" disabled={isSaving} onPress={cancel} />
            <Text className="min-w-0 flex-1 text-center font-t3-medium text-foreground" numberOfLines={1}>
              {props.name}
            </Text>
            <Button label={gt("Done")} tone="primary" size="compact" disabled={!isReady}
              loading={isSaving} onPress={save} />
          </View>
          <View className="min-h-0 flex-1 justify-center" pointerEvents={isSaving ? "none" : "auto"}>
            <WebView<object> ref={canvas} source={canvasSource} originWhitelist={["*"]}
              onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
              style={{ backgroundColor: "transparent" }}
              containerStyle={{ backgroundColor: "transparent" }} scrollEnabled={false} bounces={false}
              allowFileAccess={false} setSupportMultipleWindows={false}
              accessibilityLabel={gt("Mark up {name}", { name: props.name })}
              onLoadEnd={() => void load()} onError={loadError}
              onContentProcessDidTerminate={() => { setIsReady(false); fail(saveError); }}
              onRenderProcessGone={() => { setIsReady(false); fail(saveError); }}
              onMessage={(event) => void onCanvasMessage(event.nativeEvent.data)} />
            {!isReady && !error ? <View pointerEvents="none" className="absolute inset-0 justify-center"><AppActivityIndicator /></View> : null}
          </View>
          <View className="flex-row flex-wrap items-center justify-center py-1">
            {tools.map(({ id, name }) => (
              <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: tool === id }}
                disabled={!isReady || isSaving || label !== null}
                onPress={() => selectTool(id)}
                className={`min-h-11 justify-center rounded-full px-2 ${tool === id ? "bg-primary" : ""}`}>
                <Text className={`font-t3-medium ${tool === id ? "text-primary-foreground" : "text-foreground"}`}>{name}</Text>
              </Pressable>
            ))}
            <Button label={gt("Undo")} tone="text" size="compact"
              disabled={!canUndo || isSaving || label !== null} onPress={() => command("undo")} />
          </View>
          <View className="flex-row items-center justify-center gap-1">
            {palette.map((swatch, index) => (
              <Pressable key={swatch} accessibilityRole="radio" accessibilityLabel={colorNames[index]}
                accessibilityState={{ checked: color === swatch && tool !== "erase" }}
                disabled={!isReady || isSaving || label !== null}
                onPress={() => {
                  setColor(swatch);
                  command("color", swatch);
                  if (tool === "erase") selectTool(lastPaintTool.current);
                }}
                className={`size-11 items-center justify-center rounded-full ${color === swatch && tool !== "erase" ? "border-2 border-primary" : ""}`}>
                <View className="size-5 rounded-full border border-border" style={{ backgroundColor: swatch }} />
              </Pressable>
            ))}
          </View>
          {label !== null ? (
            <View className="flex-row items-center gap-2 py-2">
              <TextInput autoFocus value={label} onChangeText={setLabel} maxLength={160}
                returnKeyType="done" onSubmitEditing={() => finishLabel(label)}
                accessibilityLabel={gt("Image label")} placeholder={gt("Enter a label")}
                placeholderTextColor={theme["--color-foreground-muted"]}
                className="min-h-11 min-w-0 flex-1 rounded-lg bg-subtle px-3 text-foreground" />
              <Button label={gt("Add label")} size="compact" disabled={!label.trim()}
                onPress={() => finishLabel(label)} />
            </View>
          ) : null}
          {error ? <Text accessibilityRole="alert" className="py-2 text-danger-foreground">{error}</Text> : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
