import { NotebookPen as NotePencilIcon, Trash2 as TrashIcon, Bot as RobotIcon, KeyRound as KeyIcon, MessageSquareText as FeedbackIcon } from "@lucide/svelte";
import type { Component } from "svelte";
import type { AgentId, IpcContext } from "@solus/contracts/types";
import type { HostApi } from "@solus/client-core/host-api";
import { AGENT_AUTH_COMMANDS } from "@solus/contracts/agent-auth";
import { agentAuthStore, hosts, seatProviderOf, seatsStore } from "../../contexts";
import { hostPathBaseName } from "@solus/contracts/host-path";
export { parseReviewCommand } from "@solus/contracts/review";

export const REVIEW_SLASH_COMMANDS = [
  "/review",
  "/review:working-tree",
  "/review-guide",
  "/review:branch",
  "/review:pr",
] as const;

export interface SlashCommand {
  command: string;
  description: string;
  iconComponent?: Component;
  iconText?: string;
  insertTextOnSelect?: string;
  allowReadOnly?: boolean;
  providers?: readonly AgentId[];
  isOffered?: (serverId: string | undefined) => boolean;
  run?: (ctx: SlashCommandRunContext) => void | Promise<void>;
}

export interface SlashCommandRunContext {
  api: HostApi;
  argument: string;
  ipcContext: IpcContext;
  serverId?: string;
  sessionId: string | null;
  draftId?: string;
  provider: AgentId | null;
  clearCurrentConversation: () => void;
  addSystemMessage: (message: string) => void;
  sendPrompt: (text: string) => boolean;
  appendGlobalInstructions: (text: string) => void;
  requestInputFocus: () => void;
}

export interface CategorizedSlashCommands {
  solus: SlashCommand[];
  codex: SlashCommand[];
  agent: SlashCommand[];
  global: SlashCommand[];
  project: SlashCommand[];
}

export const CODEX_SLASH_COMMANDS: SlashCommand[] = [
  {
    command: '/compact',
    description: 'Compact the context of this session',
    providers: ['codex', 'antigravity'],
    run: async ({ api, ipcContext, sessionId, argument, addSystemMessage, requestInputFocus }) => {
      try {
        if (argument.trim()) addSystemMessage('Use /compact without arguments.');
        else if (!sessionId) addSystemMessage('Send a first message before you compact this session.');
        else await api.compactSession(ipcContext);
      } catch (error) {
        addSystemMessage(`Could not compact this session: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        requestInputFocus();
      }
    },
  },
  {
    command: "/goal",
    description: "Set or view the persistent goal for this session",
  },
];

export function slashCommandAppliesTo(command: SlashCommand, provider: AgentId | null | undefined, serverId?: string): boolean {
  if (command.isOffered && !command.isOffered(serverId)) return false;
  return !command.providers || (!!provider && command.providers.includes(provider));
}

function agentAuthCommand(command: (typeof AGENT_AUTH_COMMANDS)[number]["command"]) {
  const entry = AGENT_AUTH_COMMANDS.find((each) => each.command === command)!;
  return {
    command,
    description: entry.description,
    iconComponent: KeyIcon,
    providers: entry.providers,
    ...("argumentHint" in entry && { insertTextOnSelect: `${command} ` }),
  };
}

function signInTarget(ctx: SlashCommandRunContext): { serverId: string; sessionId: string } | null {
  if (ctx.serverId && ctx.sessionId) return { serverId: ctx.serverId, sessionId: ctx.sessionId };
  ctx.addSystemMessage("Send a first message, then sign in from the conversation.");
  return null;
}

function agentAuthCardTarget(ctx: SlashCommandRunContext): { serverId: string; sessionId: string } | null {
  const sessionId = ctx.sessionId ?? ctx.draftId;
  if (ctx.serverId && sessionId) return { serverId: ctx.serverId, sessionId };
  ctx.addSystemMessage("Choose where this runs, then sign in.");
  return null;
}

const AGENT_AUTH_SLASH_COMMANDS: SlashCommand[] = [
  {
    ...agentAuthCommand("/login"),
    run: (ctx) => {
      const target = signInTarget(ctx);
      const provider = seatProviderOf(ctx.provider);
      if (!target || !provider) return;
      seatsStore.requestSignIn(target.serverId, target.sessionId, provider);
    },
  },
  {
    ...agentAuthCommand("/design-login"),
    run: (ctx) => {
      const target = agentAuthCardTarget(ctx);
      if (!target) return;
      void agentAuthStore.start(target.serverId, target.sessionId, { kind: "claude-design" }, "Claude Design");
    },
  },
  {
    ...agentAuthCommand("/mcp login"),
    run: (ctx) => {
      const server = ctx.argument.trim();
      const provider = seatProviderOf(ctx.provider);
      if (!server) {
        ctx.addSystemMessage("Name a server: /mcp login <server>");
        ctx.requestInputFocus();
        return;
      }
      const target = agentAuthCardTarget(ctx);
      if (!target || !provider) return;
      const cwd = ctx.ipcContext.session.workingDirectory;
      void agentAuthStore.start(target.serverId, target.sessionId, { kind: "mcp", provider, server, cwd }, server);
    },
  },
  {
    ...agentAuthCommand("/mcp logout"),
    run: async (ctx) => {
      const server = ctx.argument.trim();
      const provider = seatProviderOf(ctx.provider);
      if (!server) {
        ctx.addSystemMessage("Name a server: /mcp logout <server>");
        ctx.requestInputFocus();
        return;
      }
      if (!ctx.serverId || !provider) return;
      const cwd = ctx.ipcContext.session.workingDirectory;
      ctx.addSystemMessage(await agentAuthStore.signOut(ctx.serverId, { kind: "mcp", provider, server, cwd }));
      ctx.requestInputFocus();
    },
  },
];

export function codexSlashCommands(provider: AgentId, includeSolusCommands: boolean): SlashCommand[] {
  return includeSolusCommands && provider === "codex" ? CODEX_SLASH_COMMANDS : [];
}

export function productFeedbackPrompt(note: string): string {
  return [
    `Help me send feedback about Solus, the app, to its developers. My note: ${note.trim()}`,
    "Write a short report from my note and from this session: what happened, what I expected, and the steps to reproduce it when you know them. Leave out secrets, tokens, personal details, file contents, private paths, and code from my projects.",
    "Then call solus_feedback with a title and the report. I review it on a card before anything is sent.",
  ].join("\n\n");
}

export const PRODUCT_FEEDBACK_SLASH_COMMAND: SlashCommand = {
  command: "/solus-feedback",
  description: "Report a problem or an idea about Solus to its developers",
  iconComponent: FeedbackIcon,
  insertTextOnSelect: "/solus-feedback ",
  isOffered: (serverId) => !import.meta.env.DEV && hosts.get(serverId)?.me.githubConnected === true,
  run: ({ argument, addSystemMessage, sendPrompt, requestInputFocus }) => {
    if (!argument.trim()) {
      addSystemMessage("Describe the problem or the idea: /solus-feedback <what happened>");
      requestInputFocus();
      return;
    }
    sendPrompt(productFeedbackPrompt(argument));
  },
};

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    command: "/clear",
    description: "Clear current conversation",
    iconComponent: TrashIcon,
    allowReadOnly: true,
    run: ({ clearCurrentConversation }) => clearCurrentConversation(),
  },
  {
    command: "/update-agent-files",
    description: "Update relevant agent files with information.",
    iconComponent: RobotIcon,
    insertTextOnSelect: "/update-agent-files ",
    run: async ({ api, argument, ipcContext, addSystemMessage, requestInputFocus }) => {
      const result = await api.updateAgentFiles(ipcContext, argument);
      if (result.success) {
        addSystemMessage(
          `Updated ${result.files?.map((file) => hostPathBaseName(file)).join(" and ") ?? "agent files"}.`,
        );
      } else {
        addSystemMessage(
          `Failed to update agent files: ${result.err ?? "Unknown error"}`,
        );
      }
      requestInputFocus();
    },
  },
  {
    command: "/update-global-instructions",
    description: "Append information to global extra instructions.",
    iconComponent: NotePencilIcon,
    insertTextOnSelect: "/update-global-instructions ",
    run: ({ argument, addSystemMessage, appendGlobalInstructions, requestInputFocus }) => {
      const text = argument.trim();
      if (!text) {
        addSystemMessage("Failed to update global instructions: No content provided");
        requestInputFocus();
        return;
      }
      appendGlobalInstructions(text);
      addSystemMessage("Updated global extra instructions.");
      requestInputFocus();
    },
  },
  ...AGENT_AUTH_SLASH_COMMANDS,
  PRODUCT_FEEDBACK_SLASH_COMMAND,
];
