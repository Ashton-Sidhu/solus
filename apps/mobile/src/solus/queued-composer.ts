import type { QueuedComposer } from "@solus/contracts/session-queue";
import { OrchestrationMessageContext } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const decode = Schema.decodeUnknownOption(OrchestrationMessageContext);

export function queuedComposer(text: string, context: OrchestrationMessageContext): QueuedComposer {
  return { text, contextJson: JSON.stringify(context) };
}

export function queuedComposerContext(composer: QueuedComposer | undefined) {
  if (composer === undefined) return undefined;
  try {
    const context = decode(JSON.parse(composer.contextJson));
    return context._tag === "Some" ? context.value : undefined;
  } catch {
    return undefined;
  }
}
