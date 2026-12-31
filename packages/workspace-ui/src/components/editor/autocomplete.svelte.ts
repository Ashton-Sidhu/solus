




import type { ComposerSkill } from "@solus/client-core/composer-skills";
import { isProseQuery } from "@solus/client-core/composer-name-search";
import { planKey } from "@solus/contracts/types";
import type { IntegrationPlace } from "@solus/contracts/integration-types";
import { mcpListPlace } from "@solus/client-core/mcp-scope";
import { joinHostPath } from "@solus/contracts/host-path";
import type {
  AgentId,
  FileMatch,
  PlanReference,
  PluginCommandsResult,
  SessionReference,
  WorkReference,
} from "@solus/contracts/types";
import {
  SLASH_COMMANDS,
  codexSlashCommands,
  slashCommandAppliesTo,
  type SlashCommand,
  type CategorizedSlashCommands,
} from "../input/slash-commands";
import { resourceAttachments, type WorkspaceContext, type PlanStore } from "../../contexts";
import type { PrsStore } from "../../contexts/prs/prs.store.svelte";
import {
  autocompleteSelectionAction,
  type AutocompleteEditor,
} from "./autocomplete-editor";
import { GLYPH, KINDS, kindFor, type RefKind } from "./unified-autocomplete/kinds";
import {
  buildRows,
  skillRows,
  fileMenuItem,
  resourceMenuItem,
  resourceTemplateMenuItem,
  ghostFor,
  isSelectable,
  sessionPreviewFor,
  type MenuItem,
  type MenuRow,
  type SelectableRow,
} from "./unified-autocomplete/rows";
import {
  findAnchor,
  readTrigger,
  triggerRunPattern,
  type Trigger,
} from "./unified-autocomplete/trigger";
import { ReferenceIndex } from "./unified-autocomplete/reference-index.svelte";
import type { FleetMachine } from "../fleet/lib/fleet-model";
import { autocompleteSessionChangedFiles } from "./autocomplete-scope";
import { searchFolders } from "../../lib/search-folders";
import { serverConnections } from "@solus/client-core/server-connections";
import { mcpStore } from "../../contexts/mcp";
import type { McpPromptChoice } from "../input/lib/mcp-prompt-composer.svelte";
import { mcpPromptItems, mcpSkillItems } from "./unified-autocomplete/mcp-prompt-items";
import type { IntegrationResource, IntegrationResourceTemplate } from "@solus/contracts/integration-types";
import { templateArgumentFields } from "@solus/client-core/integration-prompts";
import { atMenuFooter } from "./unified-autocomplete/footer";


export interface AutocompleteDeps {
  readOnly: () => boolean;
  tabId: () => string;
  serverId?: () => string | undefined;
  sessionId?: () => string | undefined;
  projectItems?: () => MenuItem[];
  workingDirectory: () => string | undefined;
  projectId?: () => string | null | undefined;
  otherFolders?: () => readonly string[];
  hosts: () => readonly FleetMachine[];
  useRelativeFilePaths: () => boolean;
  provider: () => AgentId;
  includeSolusCommands: () => boolean;
  pluginCommands: () => PluginCommandsResult;
  localSkills?: () => ComposerSkill[] | undefined;
  onSkill?: (skill: ComposerSkill, pattern: RegExp, length: number) => void;
  onCommandsOpen?: () => (() => void) | undefined;
  enableSlash?: () => boolean;
  onSolusCommand: () => ((cmd: SlashCommand) => void) | undefined;
  onMcpPrompt?: () => ((choice: McpPromptChoice) => void) | undefined;
  onResource?: () => ((resource: IntegrationResource | IntegrationResourceTemplate) => void) | undefined;
  onRefsChange?: () =>
    | ((
        planRefs: PlanReference[],
        workRefs: WorkReference[],
        sessionRefs: SessionReference[],
      ) => void)
    | undefined;
  session: WorkspaceContext;
  pullRequests: PrsStore;
  planStore: PlanStore;
  getEditor: () => AutocompleteEditor | null;
}

export function shouldUnwrapFileReferenceOnBackspace(
  event: Pick<
    KeyboardEvent,
    "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
  >,
  hasActiveFileCompletion: boolean,
): boolean {
  return (
    event.key === "Backspace" &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !hasActiveFileCompletion
  );
}

export function shouldReleaseSpacedCommandQuery(
  query: string,
  rows: readonly MenuRow[],
): boolean {
  return (
    /\s/.test(query) &&
    !rows.some((row) => row.type === "item" || row.type === "category")
  );
}

const HOVER_SUPPRESSION_MS = 400;
const SESSIONS_INDEXING: ReadonlySet<RefKind> = new Set(["session"]);
export class UnifiedAutocompleteController {
  #anchor = $state<number | null>(null);
  #firstLine = $state(false);
  #atMessageStart = $derived(this.#firstLine && this.#anchor === 0);
  #textBeforeCursor = $state("");
  #dismissed = $state(false);
  #selectedIndex = $state(0);
  cursorAnchorRect = $state<DOMRect | null>(null);

  #fileResults = $state<FileMatch[]>([]);
  #fileSearchTimer: ReturnType<typeof setTimeout> | null = null;
  #fileSearchId = 0;

  #warmedForAnchor: number | null = null;
  #isIndexLoaded = false;
  #lastFound = "";
  #lastKeyAt = 0;
  #pointer: { x: number; y: number } | null = null;

  constructor(private deps: AutocompleteDeps) {
    this.#index = new ReferenceIndex({
      session: deps.session,
      pullRequests: deps.pullRequests,
      planStore: deps.planStore,
      workingDirectory: () => deps.workingDirectory(),
      otherFolders: () => deps.otherFolders?.() ?? [],
      tabId: () => deps.tabId(),
      serverId: () => deps.serverId?.(),
      hosts: () => deps.hosts(),
    });
  }


  #pluginCommandNames = $derived.by(
    () =>
      new Set(
        [
          ...this.deps.pluginCommands().global,
          ...this.deps.pluginCommands().project,
        ].map((p) => p.name),
      ),
  );
  #agentCommands = $derived.by((): SlashCommand[] =>
    (this.deps.pluginCommands().builtin ?? [])
          .filter((c) => !this.#pluginCommandNames.has(c.name))
          .map((c) => ({
            command: `/${c.name}`,
            description: c.argumentHint
              ? `${c.description} [${c.argumentHint}]`
              : c.description,
          })),
  );

  commands = $derived.by(
    (): CategorizedSlashCommands => ({
      solus: this.deps.includeSolusCommands()
        ? SLASH_COMMANDS.filter((command) => slashCommandAppliesTo(command, this.deps.provider()))
        : [],
      codex: codexSlashCommands(
        this.deps.provider(),
        this.deps.includeSolusCommands(),
      ),
      agent: this.#agentCommands,
      global: this.deps.pluginCommands().global.map((p) => ({
        command: `/${p.name}`,
        description: p.argumentHint
          ? `${p.description} [${p.argumentHint}]`
          : p.description,
      })),
      project: this.deps.pluginCommands().project.map((p) => ({
        command: `/${p.name}`,
        description: p.argumentHint
          ? `${p.description} [${p.argumentHint}]`
          : p.description,
      })),
    }),
  );

  #commandItems = $derived.by((): MenuItem[] =>
    [
      ...this.commands.solus,
      ...this.commands.codex,
      ...this.commands.agent,
      ...this.commands.global,
      ...this.commands.project,
    ].map((command) => ({
      id: `cmd:${command.command}`,
      title: command.command.slice(1),
      meta: command.description,
      when: "",
      icon: GLYPH.cmd,
      mono: true,
      monoMeta: false,
      token: { kind: "slash", command: command.command },
      command,
    })),
  );

  #mcpPromptList = $derived.by(() => {
    const serverId = this.deps.serverId?.();
    if (!serverId || !this.deps.onMcpPrompt?.()) return null;
    return mcpStore.prompts.listFor(serverId, this.#mcpPlace());
  });

  #mcpPromptItems = $derived.by((): MenuItem[] =>
    this.#mcpPromptList
      ? mcpPromptItems(this.#mcpPromptList, this.#commandItems.map((item) => item.title))
      : [],
  );

  #mcpItems = $derived.by(() => {
    const serverId = this.deps.serverId?.();
    if (!serverId || !this.deps.onMcpPrompt?.()) return this.#mcpPromptItems;
    const skills = mcpStore.skills.listFor(serverId, this.#mcpPlace());
    return [...this.#mcpPromptItems, ...mcpSkillItems(skills)];
  });

  commandNames = $derived([
    ...this.#commandItems.map((item) => `/${item.title}`),
    ...this.#mcpPromptItems.flatMap((item) => item.mcpPrompt?.kind === "prompt" ? [item.mcpPrompt.prompt.command] : []),
  ]);


  #openFileItems = $derived.by((): MenuItem[] => {
    const touched = autocompleteSessionChangedFiles(
      this.deps.session.sessions.byId,
      this.deps.sessionId?.(),
    );
    return touched.slice(0, 8).map((path) => fileMenuItem(path, false));
  });

  #worktreeFileItems = $derived.by((): MenuItem[] => {
    const open = new Set(this.#openFileItems.map((item) => item.token.kind === "file" ? item.token.path : ""));
    return this.#fileResults
      .map((file) => {
        const path = this.deps.useRelativeFilePaths() ? file.display : file.path;
        return fileMenuItem(
          file.isDir ? `${path}/` : path,
          file.isDir,
          file.isDir ? file.path : undefined,
          file.label ?? file.display,
        );
      })
      .filter((item) => !open.has(item.token.kind === "file" ? item.token.path : ""));
  });

  #mcpPlace(): IntegrationPlace | undefined {
    return mcpListPlace(this.deps.projectId?.(), this.deps.workingDirectory());
  }

  #resourceServerId(): string {
    return this.deps.serverId?.() ?? this.deps.session.serverIdFor(this.deps.tabId());
  }

  #resourceItems = $derived.by((): MenuItem[] => {
    if (!this.deps.onResource?.()) return [];
    const serverId = this.#resourceServerId();
    const integrations = resourceAttachments.integrationsOf(serverId);
    const serverOf = (integrationId: string) => integrations.find((candidate) => candidate.id === integrationId);
    const lists = mcpStore.resources.listFor(serverId, this.#mcpPlace());
    const resources = lists.resources.flatMap((entry) => {
      const integration = serverOf(entry.integrationId);
      return integration ? [resourceMenuItem(entry, integration)] : [];
    });
    const templates = lists.templates.flatMap((entry) => {
      const integration = serverOf(entry.integrationId);
      return integration && templateArgumentFields(entry.uriTemplate) ? [resourceTemplateMenuItem(entry, integration)] : [];
    });
    return [...resources, ...templates];
  });


  #index: ReferenceIndex;

  get #byKind(): Record<RefKind, MenuItem[]> {
    return this.#index.byKind;
  }


  trigger = $derived.by((): Trigger | null => {
    const trigger = readTrigger(this.#textBeforeCursor, this.#anchor);
    if (!trigger) return null;
    if (trigger.char === ":" && !this.deps.localSkills) return null;
    if (trigger.char === "/" && this.deps.enableSlash?.() === false)
      return null;
    return trigger;
  });

  rows = $derived.by((): MenuRow[] => {
    const trigger = this.trigger;
    if (!trigger || this.deps.readOnly()) return [];
    if (trigger.char === ":") return skillRows(this.deps.localSkills?.() ?? [], trigger.query);
    return buildRows({
      trigger,
      commands: this.#commandItems,
      mcpPrompts: this.#atMessageStart ? this.#mcpItems : this.#mcpPromptItems,
      openFiles: this.#openFileItems,
      projects: trigger.char === "@" && trigger.query.trim() ? this.deps.projectItems?.() : undefined,
      worktreeFiles: this.#worktreeFileItems,
      mcpResources: this.#resourceItems,
      byKind: this.#byKind,
      linked: this.#index.linkedItems,
      linkedLabel: this.#index.linkedTaskRef,
      counts: {
        plan: this.#byKind.plan.length,
        doc: this.#byKind.doc.length,
        pr: this.#byKind.pr.length,
        session: this.#byKind.session.length,
        task: this.#byKind.task.length,
        automation: this.#byKind.automation.length,
        host: this.#byKind.host.length,
      },
      indexingKinds: this.#index.sessionsIndexing ? SESSIONS_INDEXING : undefined,
    });
  });

  selectableRows = $derived(this.rows.filter(isSelectable));

  selectedRow = $derived.by((): SelectableRow | null => {
    const rows = this.selectableRows;
    if (rows.length === 0) return null;
    return rows[Math.min(this.#selectedIndex, rows.length - 1)];
  });

  selectedIndex = $derived(
    Math.min(this.#selectedIndex, Math.max(0, this.selectableRows.length - 1)),
  );

  open = $derived(
    this.trigger !== null && !this.#dismissed && this.rows.length > 0,
  );

  ghost = $derived(ghostFor(this.selectedRow, this.trigger?.query ?? ""));

  sessionPreview = $derived(
    this.trigger ? sessionPreviewFor(this.trigger, this.selectedRow) : "",
  );

  enterVerb = $derived(
    this.selectedRow?.type === "category"
      ? "open"
      : this.selectedRow?.type === "deadEnd"
        ? "dismiss"
        : this.selectedRow?.type === "item" && this.selectedRow.item.resource
          ? "uriTemplate" in this.selectedRow.item.resource.entry ? "fill in" : "attach"
          : "insert",
  );
  tabVerb = $derived(
    this.selectedRow?.type === "category"
      ? "open"
      : this.selectedRow?.type === "item" && this.selectedRow.item.directoryPath
        ? "open"
      : this.selectedRow?.type === "deadEnd"
        ? "dismiss"
        : "complete",
  );
  showTabHint = $derived(this.selectedRow !== null);

  footer = $derived.by(() => {
    const trigger = this.trigger;
    if (!trigger) return "";
    if (trigger.char === ":") return "Insert skill instructions";
    if (trigger.char === "/")
      return `${this.selectableRows.length} commands`;
    if (trigger.char === "@")
      return atMenuFooter(
        this.selectableRows.filter((row) => row.key.startsWith("worktree:")).length,
        this.selectableRows.filter((row) => row.type === "item" && row.item.resource).length,
        this.selectableRows.filter((row) => row.key.startsWith("projects:")).length,
      );
    const total = KINDS.reduce(
      (sum, kind) => sum + this.#byKind[kind.key].length,
      0,
    );
    return `${total.toLocaleString("en-US")} referenceable`;
  });


  updateCursorAnchor() {
    this.cursorAnchorRect = this.deps.getEditor()?.cursorRect() ?? null;
  }

  clearCompletions() {
    this.#anchor = null;
    this.#dismissed = false;
    this.#selectedIndex = 0;
    this.#fileResults = [];
    this.#fileSearchId++;
    if (this.#fileSearchTimer) {
      clearTimeout(this.#fileSearchTimer);
      this.#fileSearchTimer = null;
    }
  }

  handleEditorChange(textBeforeCursor: string, trackedRefsChanged = false, firstLine?: boolean) {
    const anchor = findAnchor(textBeforeCursor) ?? this.#continuedAnchor(textBeforeCursor);
    if (anchor !== this.#anchor) {
      this.#selectedIndex = 0;
      this.#lastFound = "";
    }
    this.#textBeforeCursor = textBeforeCursor;
    this.#anchor = anchor;
    this.#firstLine = firstLine === true;
    this.#dismissed = false;

    if (trackedRefsChanged) this.syncRefs();
    const trigger = this.trigger;
    if (!trigger) {
      this.#fileResults = [];
      this.#warmedForAnchor = null;
      return;
    }

    if (trigger.char === "/" && shouldReleaseSpacedCommandQuery(trigger.query, this.rows)) {
      this.#releaseAnchor();
      return;
    }

    if (trigger.char === "@") this.#searchFiles(trigger.query);
    if (trigger.char === "@" && this.#warmedForAnchor !== trigger.anchor) {
      this.#warmedForAnchor = trigger.anchor;
      if (this.deps.onResource?.()) {
        resourceAttachments.loadInstalled();
        mcpStore.resources.ensure(this.#resourceServerId(), this.#mcpPlace());
      }
    }
    if (trigger.char === "/" && this.#warmedForAnchor !== trigger.anchor) {
      this.#warmedForAnchor = trigger.anchor;
      this.#warmCommands();
    }
    if (trigger.char === "#" && this.#warmedForAnchor !== trigger.anchor) {
      this.#warmedForAnchor = trigger.anchor;
      this.#loadReferenceIndexes();
    }
    if (!this.#releaseProse(trigger.char === "#" && this.#isIndexLoaded)) this.updateCursorAnchor();
  }

  /** The open trigger, when the text after it now has a space. Never an older trigger in the prose. */
  #continuedAnchor(textBeforeCursor: string): number | null {
    const anchor = this.#anchor;
    if (anchor === null || this.#dismissed) return null;
    if (!textBeforeCursor.startsWith(this.#textBeforeCursor.slice(0, anchor + 1))) return null;
    return readTrigger(textBeforeCursor, anchor) ? anchor : null;
  }

  #releaseAnchor() {
    this.#anchor = null;
    this.#warmedForAnchor = null;
  }

  #releaseProse(isSettled: boolean): boolean {
    const trigger = this.trigger;
    if (trigger?.char !== "@" && trigger?.char !== "#") return false;
    if (this.rows.length > 0) this.#lastFound = trigger.query;
    else if (isSettled && isProseQuery(trigger.query, this.#lastFound)) {
      this.#releaseAnchor();
      return true;
    }
    return false;
  }

  #searchFiles(query: string) {
    const searchId = ++this.#fileSearchId;
    const isOpening = this.#fileResults.length === 0;
    if (this.#fileSearchTimer) clearTimeout(this.#fileSearchTimer);
    this.#fileSearchTimer = setTimeout(
      async () => {
        const roots = searchFolders(this.deps.workingDirectory(), this.deps.otherFolders?.() ?? []);
        if (roots.length === 0) {
          this.#fileResults = [];
          this.#fileSearchTimer = null;
          return;
        }
        const serverId = this.deps.serverId?.();
        const api = serverId
          ? serverConnections.apiFor(serverId)
          : this.deps.session.apiFor(this.deps.tabId());
        const result = await api.searchFiles(query.trimEnd(), roots);
        if (searchId !== this.#fileSearchId) return;
        this.#fileResults = result.files;
        this.#selectedIndex = 0;
        this.#fileSearchTimer = null;
        this.#releaseProse(true);
      },
      isOpening ? 0 : 80,
    );
  }

  #warmCommands() {
    const serverId = this.deps.serverId?.();
    if (serverId && this.deps.onMcpPrompt?.()) {
      const place = this.#mcpPlace();
      mcpStore.prompts.ensure(serverId, place);
      if (this.#atMessageStart) mcpStore.skills.ensure(serverId, place);
    }
    this.deps.onCommandsOpen?.()?.();
  }

  #loadReferenceIndexes() {
    this.#isIndexLoaded = false;
    void this.#index.warm().then(() => { this.#isIndexLoaded = true; });
  }

  syncRefs() {
    const onRefsChange = this.deps.onRefsChange?.();
    if (!onRefsChange) return;
    const refs = this.deps.getEditor()?.extractTrackedReferences?.();
    if (refs) onRefsChange(refs.planRefs, refs.workRefs, refs.sessionRefs);
  }


  drill = (kind: RefKind) => {
    const trigger = this.trigger;
    if (!trigger) return;
    const editor = this.deps.getEditor();
    editor?.replaceTrigger(
      triggerRunPattern(this.#textBeforeCursor, trigger.anchor),
      `#${kindFor(kind).slug}/`,
    );
    this.#selectedIndex = 0;
    editor?.focus();
  };

  leaveScope = () => {
    const trigger = this.trigger;
    if (!trigger) return;
    const editor = this.deps.getEditor();
    editor?.replaceTrigger(
      triggerRunPattern(this.#textBeforeCursor, trigger.anchor),
      trigger.char,
    );
    this.#selectedIndex = 0;
    editor?.focus();
  };

  accept = (item: MenuItem) => {
    if (this.deps.readOnly()) return;
    const trigger = this.trigger;
    if (!trigger) return;

    if (item.mcpPrompt) {
      this.clearCompletions();
      this.deps.onMcpPrompt?.()?.(item.mcpPrompt);
      return;
    }

    if (item.command?.run) {
      this.clearCompletions();
      this.deps.onSolusCommand()?.(item.command);
      return;
    }

    const pattern = triggerRunPattern(this.#textBeforeCursor, trigger.anchor);
    const editor = this.deps.getEditor();
    if (item.skillCommand) {
      editor?.replaceTrigger(pattern, item.skillCommand + " ");
      this.clearCompletions();
      editor?.focus();
      return;
    }
    if (item.resource) {
      editor?.replaceTrigger(pattern, "");
      this.clearCompletions();
      this.deps.onResource?.()?.(item.resource.entry);
      editor?.focus();
      return;
    }
    editor?.insertReference(item.token, pattern);
    this.#afterAccept(item);
    this.clearCompletions();
    editor?.focus();
  };

  #afterAccept(item: MenuItem) {
    const { token } = item;
    if (token.kind === "plan") {
      const descriptor = this.deps.planStore.cachedDescriptors.find(
        (d) => planKey(d.sessionId, d.planToolUseId) === token.planId,
      );
      if (descriptor)
        void this.deps.planStore.loadFromDisk({
          serverId: descriptor.serverId,
          sessionId: descriptor.sessionId,
          planToolUseId: descriptor.planToolUseId,
          projectPath: descriptor.projectPath,
          cwd: descriptor.cwd,
          timestamp: descriptor.timestamp,
          filePath: descriptor.planFilePath,
          title: descriptor.title,
          status: descriptor.status,
          bookmarked: descriptor.bookmarked,
          bookmarkedAt: descriptor.bookmarkedAt,
          ctx: this.deps.session.ctx,
          provider: descriptor.provider,
        });
    } else if (token.kind === "work") {
      void this.deps.session.worksStore.ensureContent(token.workId, "composer-work-select");
    }
    if (token.kind === "plan" || token.kind === "work" || token.kind === "session")
      this.syncRefs();
  }

  activate = (row: SelectableRow) => {
    if (row.type === "item" && row.item.localSkill) {
      const trigger = this.trigger;
      if (trigger?.char !== ":" || this.deps.readOnly() ||
        this.deps.getEditor()?.textBeforeCursor() !== this.#textBeforeCursor) return;
      const pattern = triggerRunPattern(this.#textBeforeCursor, trigger.anchor);
      this.deps.onSkill?.(row.item.localSkill, pattern, trigger.query.length + 1);
      return;
    }
    if (row.type === "category") this.drill(row.kind);
    else if (row.type === "item") this.accept(row.item);
    else if (row.action === "back") this.leaveScope();
    else this.clearCompletions();
  };

  acceptGhost = () => {
    const ghost = this.ghost;
    if (!ghost) return;
    const trigger = this.trigger;
    if (!trigger) return;
    const editor = this.deps.getEditor();
    editor?.replaceTrigger(
      triggerRunPattern(this.#textBeforeCursor, trigger.anchor),
      this.#textBeforeCursor.slice(trigger.anchor) + ghost,
    );
    this.#selectedIndex = 0;
    editor?.focus();
  };

  drillFileDirectory = (item: MenuItem) => {
    const trigger = this.trigger;
    if (!trigger || !item.directoryPath || this.deps.readOnly()) return;
    const editor = this.deps.getEditor();
    editor?.replaceTrigger(
      triggerRunPattern(this.#textBeforeCursor, trigger.anchor),
      `@${joinHostPath(item.directoryPath, "")}`,
    );
    this.#selectedIndex = 0;
    editor?.focus();
  };

  dismiss = () => {
    this.#dismissed = true;
  };

  hoverRow = (index: number, event: MouseEvent) => {
    if (Date.now() - this.#lastKeyAt < HOVER_SUPPRESSION_MS) return;
    const { clientX: x, clientY: y } = event;
    if (this.#pointer?.x === x && this.#pointer?.y === y) return;
    this.#pointer = { x, y };
    this.#selectedIndex = index;
  };


  #handleFileRefBackspace(e: KeyboardEvent): boolean {
    if (
      !shouldUnwrapFileReferenceOnBackspace(e, this.trigger?.char === "@")
    )
      return false;
    if (this.deps.readOnly()) return false;
    const editor = this.deps.getEditor();
    if (!editor?.unwrapFileReferenceBeforeCursor()) return false;
    e.preventDefault();
    return true;
  }

  handleKeyDown(e: KeyboardEvent): boolean {
    const trigger = this.trigger;

    if (
      e.key === "Backspace" &&
      trigger &&
      trigger.path.length > 0 &&
      !trigger.query
    ) {
      e.preventDefault();
      this.leaveScope();
      return true;
    }
    if (this.#handleFileRefBackspace(e)) return true;
    if (!this.open) return false;

    const rows = this.selectableRows;
    const selectedRow = this.selectedRow;
    const selectionAction = autocompleteSelectionAction(
      e.key,
      selectedRow?.type === "item" && !!selectedRow.item.directoryPath,
    );
    if (selectionAction) {
      e.preventDefault();
      this.#lastKeyAt = Date.now();
      if (selectedRow?.type === "item" && selectionAction === "drill")
        this.drillFileDirectory(selectedRow.item);
      else if (selectedRow)
        this.activate(selectedRow);
      return true;
    }

    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        this.#lastKeyAt = Date.now();
        const step = e.key === "ArrowDown" ? 1 : rows.length - 1;
        this.#selectedIndex = (this.selectedIndex + step) % rows.length;
        return true;
      }
      case "ArrowRight": {
        const row = this.selectedRow;
        const atEnd = this.#caretAtLineEnd(e);
        if (row?.type === "category" && atEnd) {
          e.preventDefault();
          this.#lastKeyAt = Date.now();
          this.drill(row.kind);
          return true;
        }
        if (this.ghost && atEnd) {
          e.preventDefault();
          this.#lastKeyAt = Date.now();
          this.acceptGhost();
          return true;
        }
        return false;
      }
      case "ArrowLeft":
        if (trigger && trigger.path.length > 0 && !trigger.query) {
          e.preventDefault();
          this.leaveScope();
          return true;
        }
        return false;
      case "Escape":
        e.preventDefault();
        this.dismiss();
        return true;
      default:
        return false;
    }
  }

  #caretAtLineEnd(e: KeyboardEvent): boolean {
    const target = e.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
      return target.selectionStart === target.value.length;
    return this.deps.getEditor()?.isCaretAtLineEnd() ?? true;
  }
}
