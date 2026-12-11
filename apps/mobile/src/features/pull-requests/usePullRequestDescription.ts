import {
  descriptionDraftInForce,
  settleDescriptionSave,
  startDescriptionSave,
  type DescriptionDraft,
} from "@solus-mobile/features/prs/lib/description-draft";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { setMarkdownTaskChecked } from "@solus-mobile/lib/shared/markdownTaskEdits";
import type { PullRequest } from "@solus/contracts/providers";
import { useGT } from "gt-react-native";
import { useState } from "react";
import * as Dialog from "../../components/ui/Dialog";
import { solus } from "../../runtime";
import { usePullRequestRef, type PullRequestParams } from "./pullRequestRef";
import { m } from "../../i18n/messages";

export function usePullRequestDescription(
  params: PullRequestParams,
  pr: PullRequest | null,
  canEdit: boolean,
) {
  const ref = usePullRequestRef(params);
  const gt = useGT();
  const [draft, setDraft] = useState<DescriptionDraft | null>(null);
  const observedAt = pr ? Date.parse(pr.updatedAt) : undefined;
  const kept = descriptionDraftInForce(draft, pr?.url ?? "", observedAt);
  if (kept !== draft) setDraft(kept);
  const body = kept?.body ?? pr?.body ?? "";
  const save = async (current: PullRequest, next: string) => {
    setDraft((shown) => startDescriptionSave(shown, { url: current.url, observedAt }, next));
    const result = await settle(() => solus.pullRequestActions.update(ref, { body: next }));
    setDraft((shown) => settleDescriptionSave(shown, current.url, result.ok));
    if (!result.ok) {
      Dialog.alert(
        gt("Could not save the description"),
        errorDisplayMessage(result.error, m) ?? gt("Try again."),
      );
    }
  };
  return {
    body,
    pending: kept !== null,
    toggleTask:
      canEdit && pr !== null
        ? ({ markerOffset, checked }: { markerOffset: number; checked: boolean }) => {
            const next = setMarkdownTaskChecked(body, markerOffset, checked);
            if (next === body) return false;
            void save(pr, next);
            return true;
          }
        : undefined,
  };
}
