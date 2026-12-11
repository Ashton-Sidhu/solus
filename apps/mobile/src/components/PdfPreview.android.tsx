import { FilePasswordPrompt } from "../features/files/FilePasswordPrompt";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { msg, useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Pdf from "react-native-pdf-jsi";

import { FilePreviewLoading, FilePreviewNotice } from "../features/files/FilePreviewFeedback";
import { pdfInitialPage, pdfLinkUrl, preparePdfPreview } from "../lib/pdfPreview";
import { m } from "../i18n/messages";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import { ControlPill } from "./ui/ControlPill";

type PreparedPdf = NonNullable<Awaited<ReturnType<typeof preparePdfPreview>>>;

interface PdfLoad {
  readonly attempt: number;
  readonly file: PreparedPdf | null;
  readonly error: string | null;
}

function usePreparedPdf(uri: string) {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<PdfLoad | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let file: PreparedPdf | null = null;
    void preparePdfPreview(uri, controller.signal).then(
      (prepared) => {
        if (controller.signal.aborted) return prepared?.dispose();
        if (prepared === null) return;
        file = prepared;
        setLoad({ attempt, file: prepared, error: null });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({
          attempt,
          file: null,
          error:
            cause instanceof Error
              ? (errorDisplayMessage(cause, m) ?? cause.message)
              : m(msg("The PDF could not be loaded.")),
        });
      },
    );
    return () => {
      controller.abort();
      file?.dispose();
    };
  }, [uri, attempt]);
  return {
    load: load?.attempt === attempt ? load : null,
    retry: () => setAttempt((value) => value + 1),
  };
}

export function PdfPreview(props: { readonly uri: string }) {
  return <PdfPreviewSession key={props.uri} uri={props.uri} />;
}

function PdfPreviewSession(props: { readonly uri: string }) {
  const gt = useGT();
  const { load, retry } = usePreparedPdf(props.uri);
  const [unrenderable, setUnrenderable] = useState<unknown>(null);
  const file = load?.file ?? null;
  const [challenge, setChallenge] = useState<{ file: typeof file; incorrect: boolean } | null>(
    null,
  );
  const [attempt, setAttempt] = useState<{ file: typeof file; password: string } | null>(null);
  const error =
    file !== null && unrenderable === file
      ? gt("The PDF could not be rendered. It may be damaged.")
      : (load?.error ?? null);
  const localUri = file?.uri ?? null;

  if (error) {
    return (
      <View className="flex-1 gap-4 bg-card">
        <FilePreviewNotice title={gt("Could not load PDF")}>{error}</FilePreviewNotice>
        <View className="items-center">
          <ControlPill label={gt("Try again")} variant="pill" onPress={retry} />
        </View>
      </View>
    );
  }
  if (localUri === null)
    return <FilePreviewLoading message={gt("Loading PDF...")} background="card" />;

  return (
    <View className="flex-1 bg-card">
      {challenge !== null && challenge.file === file ? (
        <FilePasswordPrompt
          incorrect={challenge.incorrect}
          onSubmit={(password) => {
            setAttempt({ file, password });
            setChallenge(null);
          }}
        />
      ) : (
        <Pdf
          password={attempt?.file === file ? attempt?.password : undefined}
          onPasswordRequired={({ incorrect }) => {
            setAttempt(null);
            setChallenge({ file, incorrect });
          }}
          source={{ uri: localUri }}
          initialPage={pdfInitialPage(props.uri) - 1}
          enableAnnotationRendering
          enableDoubleTapZoom
          onLinkPress={({ url: href }) => {
            const url = pdfLinkUrl(href, props.uri);
            if (url !== null) void tryOpenExternalUrl(url, "file-preview");
          }}
          onError={() => {
            setUnrenderable(file);
          }}
          style={{ flex: 1, width: "100%" }}
        />
      )}
    </View>
  );
}
