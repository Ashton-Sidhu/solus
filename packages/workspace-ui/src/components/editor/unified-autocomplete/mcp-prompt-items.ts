import { skillCommandLine, type IntegrationSkill } from "@solus/contracts/integrations/skills";
import { argumentHint, promptsBesideCommands } from "@solus/client-core/integration-prompts";
import type { IntegrationPrompt, IntegrationPromptSignIn } from "@solus/contracts/integrations/prompts";
import { GLYPH } from "./kinds";
import type { MenuItem } from "./rows";

export function mcpSkillItems(skills: readonly IntegrationSkill[]): MenuItem[] {
  return skills.map((skill) => ({
    id: `skill:${skill.integrationId}:${skill.uri}`,
    title: skill.command.slice(1),
    meta: skill.description,
    when: "skill",
    icon: GLYPH.cmd,
    mono: true,
    monoMeta: false,
    token: { kind: "slash", command: skill.command },
    skillCommand: skillCommandLine(skill),
  }));
}

export function mcpPromptItems(
  list: { prompts: readonly IntegrationPrompt[]; signIn: readonly IntegrationPromptSignIn[] },
  commandTitles: readonly string[],
): MenuItem[] {
  const prompts = promptsBesideCommands(list.prompts, commandTitles.map((title) => `/${title}`));
  return [
    ...prompts.map((prompt): MenuItem => ({
      id: `mcp:${prompt.command}`,
      title: prompt.command.slice(1),
      meta: prompt.description ?? prompt.title ?? prompt.integrationName,
      when: argumentHint(prompt),
      icon: GLYPH.cmd,
      mono: true,
      monoMeta: false,
      token: { kind: "slash", command: prompt.command },
      mcpPrompt: { kind: "prompt", prompt },
    })),
    ...list.signIn.map((server): MenuItem => ({
      id: `mcp-sign-in:${server.integrationId}`,
      title: `${server.slug}:`,
      meta: server.needs === "environment"
        ? `Give the values of ${server.integrationName} to use its prompts`
        : `Sign in to ${server.integrationName} to use its prompts`,
      when: server.needs === "environment" ? "values" : "sign in",
      icon: GLYPH.cmd,
      mono: true,
      monoMeta: false,
      token: { kind: "slash", command: `/${server.slug}:` },
      mcpPrompt: { kind: "sign-in", server },
    })),
  ];
}
