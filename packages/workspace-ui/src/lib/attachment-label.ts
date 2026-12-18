import type { Attachment } from "@solus/contracts/types";

const GENERATED_PASTED_IMAGE_NAME = /^pasted image(?: \d+)?\.[a-z0-9.+-]+$/i;
const GENERATED_PASTED_TEXT_NAME = /^pasted[ _]text[ _]\d{4}-\d{2}-\d{2}[ _]\d{6}(?:[ _]\d+)?\.txt$/i;

export function isPastedText(attachment: Pick<Attachment, "type" | "name">): boolean {
  return attachment.type === "file" && GENERATED_PASTED_TEXT_NAME.test(attachment.name);
}

export function isVoiceRecording(attachment: Pick<Attachment, "type" | "name">): boolean {
  return attachment.type === "file" && /^Voice(?: \d+)?\.(wav|m4a)$/i.test(attachment.name);
}

export function attachmentLabel(attachment: Pick<Attachment, "type" | "name">): string {
  if (
    attachment.type === "image" &&
    GENERATED_PASTED_IMAGE_NAME.test(attachment.name)
  ) {
    return "Pasted image";
  }
  if (isPastedText(attachment)) {
    return "Pasted text";
  }

  return attachment.name;
}
