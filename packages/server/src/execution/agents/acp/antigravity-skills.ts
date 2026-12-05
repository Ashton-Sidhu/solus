/**
 * Antigravity's skills and the files of its profile (docs/plans/antigravity-provider.md §7.1).
 *
 * The skill folders and the files linked into a private profile follow T3 Code
 * (`pingdotgg/t3code` commit b8ef0600, `apps/server/src/provider/Drivers/AntigravitySkills.ts`
 * and `apps/server/src/provider/antigravityAuthSupport.ts`):
 *
 *   MIT License. Copyright (c) 2026 T3 Tools Inc.
 *   Permission is hereby granted, free of charge, to any person obtaining a copy
 *   of this software and associated documentation files (the "Software"), to deal
 *   in the Software without restriction, including without limitation the rights
 *   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 *   copies of the Software, and to permit persons to whom the Software is
 *   furnished to do so, subject to the following conditions: The above copyright
 *   notice and this permission notice shall be included in all copies or
 *   substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
 *   WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
 */
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, rmdirSync, statSync, symlinkSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import type { PluginCommand, PluginCommandsResult } from '@solus/contracts/types'
import { createLogger } from '../../../logger'

const log = createLogger('AntigravitySkills', 'antigravity-skills.ts')

export function antigravityProfileFilesHome(profile: string): string {
  return join(profile, 'config')
}

const GLOBAL_SKILL_FOLDERS = [['config', 'skills'], ['antigravity-cli', 'skills']] as const
const PROJECT_SKILL_FOLDERS = [['.gemini', 'skills'], ['.agents', 'skills'], ['.agent', 'skills']] as const
const LINKED_FILES = [['AGENTS.md'], ['GEMINI.md'], ['config', 'skills.json'], ['config', 'mcp_config.json']] as const

const MAX_SKILLS = 500
const FRONTMATTER_BYTES = 4096

export function linkHostGeminiConfig(profile: string, userGemini = join(homedir(), '.gemini')): void {
  for (const segments of GLOBAL_SKILL_FOLDERS) ensureLink(join(profile, ...segments), join(userGemini, ...segments), 'dir')
  for (const segments of LINKED_FILES) ensureLink(join(profile, ...segments), join(userGemini, ...segments), 'file')
}

function ensureLink(link: string, target: string, type: 'dir' | 'file'): void {
  try {
    const current = lstatOrNull(link)
    if (!existsSync(target)) {
      if (current?.isSymbolicLink()) unlinkSync(link)
      return
    }
    if (current?.isSymbolicLink()) {
      if (resolve(dirname(link), readlinkSync(link)) === target) return
      unlinkSync(link)
    } else if (current?.isDirectory()) {
      if (readdirSync(link).length > 0) return
      rmdirSync(link)
    } else if (current) {
      if (!current.isFile() || current.size > 0) return
      unlinkSync(link)
    }
    mkdirSync(dirname(link), { recursive: true })
    symlinkSync(target, link, type)
  } catch (error) {
    log.warn('antigravity_link_failed', { link, error: error instanceof Error ? error.message : String(error) })
  }
}

function lstatOrNull(path: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

export function listAntigravitySkills(workingDirectory: string, profile: string): PluginCommandsResult {
  const seen = new Set<string>()
  const project = PROJECT_SKILL_FOLDERS.flatMap((segments) => skillsIn(join(workingDirectory, ...segments), seen))
  const global = GLOBAL_SKILL_FOLDERS.flatMap((segments) => skillsIn(join(profile, ...segments), seen))
  return { global: [...global, ...pluginSkills(profile, seen)], project }
}

const pluginPreferencesSchema = z.object({ plugins: z.record(z.string(), z.looseObject({ enabled: z.boolean().optional() })).optional() })
const MAX_CONFIG_BYTES = 256 * 1024

function disabledPlugins(profile: string): Set<string> {
  const file = join(profile, 'config', 'config.json')
  try {
    if (statSync(file).size > MAX_CONFIG_BYTES) return new Set()
    const preferences = pluginPreferencesSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    const plugins = preferences.success ? preferences.data.plugins ?? {} : {}
    return new Set(Object.entries(plugins).filter(([, plugin]) => plugin.enabled === false).map(([name]) => name))
  } catch {
    return new Set()
  }
}

function pluginSkills(profile: string, seen: Set<string>): PluginCommand[] {
  const folder = join(profile, 'config', 'plugins')
  let plugins: string[]
  try {
    plugins = readdirSync(folder).sort()
  } catch {
    return []
  }
  const disabled = disabledPlugins(profile)
  return plugins.filter((plugin) => !plugin.startsWith('.') && !disabled.has(plugin)).flatMap((plugin) => skillsIn(join(folder, plugin, 'skills'), seen))
}

function skillsIn(folder: string, seen: Set<string>): PluginCommand[] {
  let entries: string[]
  try {
    entries = readdirSync(folder).sort()
  } catch {
    return []
  }
  const skills: PluginCommand[] = []
  for (const entry of entries) {
    if (seen.size >= MAX_SKILLS || entry.startsWith('.')) continue
    const file = skillFileOf(join(folder, entry))
    if (!file) continue
    const { name, description } = frontmatterOf(file)
    const skillName = name ?? entry
    if (seen.has(skillName)) continue
    seen.add(skillName)
    skills.push({ name: skillName, description: description ?? '', kind: 'skill', path: file })
  }
  return skills
}

function skillFileOf(folder: string): string | null {
  try {
    const file = readdirSync(folder).find((name) => name.toLowerCase() === 'skill.md')
    return file ? join(folder, file) : null
  } catch {
    return null
  }
}

interface SkillFrontmatter {
  name: string | null
  description: string | null
}

function frontmatterOf(file: string): SkillFrontmatter {
  const buffer = Buffer.alloc(FRONTMATTER_BYTES)
  let length = 0
  try {
    const descriptor = openSync(file, 'r')
    try {
      length = readSync(descriptor, buffer, 0, FRONTMATTER_BYTES, 0)
    } finally {
      closeSync(descriptor)
    }
  } catch {
    return { name: null, description: null }
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(buffer.subarray(0, length).toString('utf8'))
  const field = (key: string) => {
    const value = match ? new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(match[1]!)?.[1]?.trim() : undefined
    return value ? value.replace(/^(['"])(.*)\1$/, '$2') || null : null
  }
  return { name: field('name'), description: field('description') }
}
