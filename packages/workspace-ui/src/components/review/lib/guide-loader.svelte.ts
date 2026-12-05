import type { FileDiffLoadedFiles, FileDiffMetadata } from "@pierre/diffs";
import { reviewGuideTargetId } from "@solus/contracts/review";
import type { ReviewContext, ReviewGuide, ReviewGuideRequestOptions, ReviewProgressStep, ReviewGuideTarget } from "@solus/contracts/review";
import type { AgentId, DiffScope, IpcContext, ReasoningEffort } from "@solus/contracts/types";
import { loadDiffFiles as loadScopedDiffFiles } from "../../../lib/diff-file-loader";
import { requestInputFocus } from "../../../lib/inputFocus";
import type { HostApi } from "@solus/client-core/host-api";
import { serverConnections } from "@solus/client-core/server-connections";

export interface GuideLoaderOptions {
  getApi: () => HostApi;
  getServerId: () => string;
  getCtx: () => IpcContext;
  getKey: () => string;
  getTarget?: () => ReviewGuideTarget | undefined;
  getCurrentRevision?: () => { headSha?: string; baseSha?: string } | null;
  getAgent: () => { agent: AgentId; model: string | null; reasoningEffort: ReasoningEffort | null };
  getResolvedReviewContext?: () => ReviewContext | null;
  getHostPatch?: (scope: Extract<DiffScope, { kind: "pr" }>) => string | null;
}

function guideRequestOptions(opts: GuideLoaderOptions): ReviewGuideRequestOptions {
  const target = opts.getTarget?.();
  return {
    ...opts.getAgent(),
    ...(target ? { target } : { scope: "branch" }),
  };
}

function generationFailure(generated: Awaited<ReturnType<HostApi["generateGuide"]>>): string | null {
  if (!generated) return "The guide could not be generated.";
  return generated.outdated && !generated.persisted
    ? "The change moved while the guide was being generated. Generate it again."
    : null;
}

export class GuideLoader {
  guide = $state<ReviewGuide | null>(null);
  diffScope = $state<Extract<DiffScope, { kind: "pr" }> | null>(null);
  loading = $state(false);
  generating = $state(false);
  progressStep = $state<ReviewProgressStep>("preparing");
  error = $state<string | null>(null);
  #loadedRevision = $state<{ headSha?: string; baseSha?: string } | null>(null);
  #loadVersion = 0;
  #loadedIdentity = "";

  get stale(): boolean {
    const guide = this.guide;
    const revision = this.currentRevision;
    if (!guide || !revision) return false;
    return !!((guide.headSha && revision.headSha && guide.headSha !== revision.headSha)
      || (this.#opts.getTarget?.()?.kind === "pr" && guide.baseSha && revision.baseSha && guide.baseSha !== revision.baseSha));
  }

  get freshnessUnknown(): boolean {
    if (!this.guide) return false;
    const revision = this.currentRevision;
    return !this.guide.headSha || !revision?.headSha
      || (this.#opts.getTarget?.()?.kind === "pr" && (!this.guide.baseSha || !revision.baseSha));
  }

  private get currentRevision(): { headSha?: string; baseSha?: string } | null {
    const target = this.#opts.getTarget?.();
    if (this.#opts.getCurrentRevision) {
      const revision = this.#opts.getCurrentRevision();
      return revision ?? (target?.kind === "pr" ? null : this.#loadedRevision);
    }
    return target?.kind === "pr" ? target : this.#loadedRevision;
  }

  get patch(): string {
    const scope = this.diffScope;
    const hosted = scope && this.guide ? this.#hostPatchFor(this.guide, scope, this.currentRevision) : null;
    return hosted ?? this.#loadedPatch;
  }

  #hostPatchFor(guide: ReviewGuide, scope: Extract<DiffScope, { kind: "pr" }>, revision: { headSha?: string; baseSha?: string } | null): string | null {
    if (this.#opts.getTarget?.()?.kind === "pr"
      && (guide.headSha !== revision?.headSha || guide.baseSha !== revision?.baseSha)) return null;
    return this.#opts.getHostPatch?.(scope) ?? null;
  }

  #loadedPatch = $state("");
  #opts: GuideLoaderOptions;
  constructor(opts: GuideLoaderOptions) {
    this.#opts = opts;
  }

  async load(regenerate: boolean, generateIfMissing = true): Promise<void> {
    const ctx = this.#opts.getCtx();
    const key = this.#opts.getKey();
    const api = this.#opts.getApi();
    const serverId = this.#opts.getServerId();
    const target = this.#opts.getTarget?.();
    const identity = `${serverId}::${target ? reviewGuideTargetId(target) : key}`;
    const version = ++this.#loadVersion;
    const current = () => {
      const liveTarget = this.#opts.getTarget?.();
      return version === this.#loadVersion
        && identity === `${this.#opts.getServerId()}::${liveTarget ? reviewGuideTargetId(liveTarget) : this.#opts.getKey()}`;
    };
    if (identity !== this.#loadedIdentity) {
      this.guide = null;
      this.diffScope = null;
      this.#loadedPatch = "";
      this.#loadedRevision = null;
      this.#loadedIdentity = identity;
    }
    this.loading = true;
    this.error = null;
    try {
      const cached = regenerate ? null : await api.readGuide(ctx, key, target);
      if (!current()) return;
      let guide = cached;
      if (!guide && generateIfMissing) {
        this.progressStep = "preparing";
        const unsubscribe = serverConnections.eventsFor(serverId).subscribe('review.progressChanged', (event) => {
          if (current() && event.key === key) this.progressStep = event.step;
        });
        this.generating = true;
        try {
          const generated = await api.generateGuide(ctx, guideRequestOptions(this.#opts));
          if (!current()) return;
          const failure = generationFailure(generated);
          if (failure || !generated) throw new Error(failure ?? "The guide could not be generated.");
          guide = generated.guide;
        } finally {
          unsubscribe();
          if (version === this.#loadVersion) this.generating = false;
        }
      }
      if (!current()) return;
      const comparison = await this.#loadComparison(api, ctx, guide, target, current);
      if (!current()) return;
      this.guide = guide;
      this.diffScope = comparison.diffScope;
      this.#loadedPatch = comparison.patch;
      this.#loadedRevision = comparison.revision;
    } catch (error) {
      if (!current()) return;
      this.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      if (version === this.#loadVersion) this.loading = false;
    }
  }

  async #loadComparison(
    api: HostApi,
    ctx: IpcContext,
    guide: ReviewGuide | null,
    target: ReviewGuideTarget | undefined,
    current: () => boolean,
  ): Promise<{
    revision: { headSha?: string; baseSha?: string } | null;
    diffScope: Extract<DiffScope, { kind: "pr" }> | null;
    patch: string;
  }> {
    let revision: { headSha?: string; baseSha?: string } | null = null;
    if (!guide || guide.sections.length === 0) return { revision, diffScope: null, patch: "" };
    if (target?.kind === "pr") {
      revision = this.currentRevision;
    } else {
      revision = this.#opts.getResolvedReviewContext?.() ?? await api.getReviewContext(ctx);
    }
    const baseSha = guide.baseSha ?? revision?.baseSha;
    const diffScope: Extract<DiffScope, { kind: "pr" }> | null = baseSha ? { kind: "pr", baseSha } : null;
    if (!current() || !diffScope || this.#hostPatchFor(guide, diffScope, revision) != null) {
      return { revision, diffScope, patch: "" };
    }
    const patch = target?.kind === "pr"
      ? await this.#loadPrPatch(api, target, guide, diffScope.baseSha, current)
      : (await api.diff(ctx, { scope: diffScope }))?.patch ?? "";
    return { revision, diffScope, patch };
  }

  async #loadPrPatch(
    api: HostApi,
    target: Extract<ReviewGuideTarget, { kind: "pr" }>,
    guide: ReviewGuide,
    baseSha: string,
    current: () => boolean,
  ): Promise<string> {
    if (!guide.headSha) throw new Error("The saved guide has no review revision. Generate it again.");
    let cursor: string | undefined;
    const pages: string[] = [];
    do {
      const result = await api.prGetDiff({
        repo: { host: target.host, owner: target.owner, repo: target.repo },
        number: target.number, baseSha, headSha: guide.headSha, cursor, guide: true,
      });
      if (!current()) return "";
      pages.push(result.patch);
      if (result.truncated && !result.nextCursor) throw new Error("The guide comparison is too large to load completely.");
      cursor = result.nextCursor ?? undefined;
    } while (cursor);
    return pages.join("\n");
  }

  refresh(): Promise<void> {
    const loading = this.load(true, true);
    requestInputFocus();
    return loading;
  }

  trackProgress(): () => void {
    return serverConnections
      .eventsFor(this.#opts.getServerId())
      .subscribe('review.progressChanged', (event) => {
        if (event.key !== this.#opts.getKey()) return;
        this.progressStep = event.step;
      });
  }

  loadDiffFiles = async (fileDiff: FileDiffMetadata): Promise<FileDiffLoadedFiles> => {
    const target = this.#opts.getTarget?.();
    const guide = this.guide;
    if (target?.kind === "pr") {
      if (!guide?.baseSha || !guide.headSha) throw new Error("The guide comparison is unavailable.");
      const result = await this.#opts.getApi().prGetDiffFileContents({
        repo: { host: target.host, owner: target.owner, repo: target.repo },
        number: target.number, baseSha: guide.baseSha, headSha: guide.headSha, guide: true,
        oldPath: fileDiff.prevName ?? fileDiff.name, newPath: fileDiff.name, changeType: fileDiff.type,
      });
      return {
        oldFile: fileDiff.type === "rename-pure" ? null : {
          name: fileDiff.prevName ?? fileDiff.name, contents: result.oldContents,
          cacheKey: `${guide.baseSha}:${fileDiff.prevName ?? fileDiff.name}`,
        },
        newFile: { name: fileDiff.name, contents: result.newContents, cacheKey: `${guide.headSha}:${fileDiff.name}` },
      };
    }
    if (!this.diffScope) {
      throw new Error("Review comparison is unavailable");
    }
    return loadScopedDiffFiles(
      this.#opts.getApi(),
      this.#opts.getCtx(),
      this.diffScope,
      fileDiff,
    );
  };
}
