/**
 * Antigravity's skills and the files of its profile (docs/plans/antigravity-provider.md §7.1).
 *
 * The skill folders, the skills.json and plugin.json discovery, and the files linked or
 * copied into a private profile follow T3 Code (`pingdotgg/t3code` commit 72d473b6,
 * `apps/server/src/provider/Drivers/AntigravitySkills.ts`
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
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import type { PluginCommand, PluginCommandsResult } from '@solus/contracts/types'
import { createLogger } from '../../../logger'

const log = createLogger('AntigravitySkills', 'antigravity-skills.ts')

export function antigravityProfileFilesHome(profile: string): string {
  return join(profile, 'config')
}

const GLOBAL_SKILL_FOLDERS = [['config', 'skills'], ['antigravity-cli', 'skills']] as const
const LINKED_FILES = [['AGENTS.md'], ['GEMINI.md'], ['config', 'skills.json'], ['config', 'mcp_config.json']] as const
const COPY_RECORD = '.solus-config-copies.json'

export function linkHostGeminiConfig(profile: string, userGemini = join(homedir(), '.gemini'), platform: NodeJS.Platform = process.platform): void {
  const directoryType = platform === 'win32' ? 'junction' : 'dir'
  for (const segments of GLOBAL_SKILL_FOLDERS) ensureLink(join(profile, ...segments), join(userGemini, ...segments), directoryType)
  if (platform === 'win32') {
    copyHostGeminiFiles(profile, userGemini)
    return
  }
  for (const segments of LINKED_FILES) ensureLink(join(profile, ...segments), join(userGemini, ...segments), 'file')
}

function ensureLink(link: string, target: string, type: 'dir' | 'junction' | 'file'): void {
  try {
    const current = lstatOrNull(link)
    if (!existsSync(target)) {
      if (current?.isSymbolicLink()) unlinkSync(link)
      return
    }
    if (current?.isSymbolicLink()) {
      if (resolve(dirname(link), readlinkSync(link).replace(/^\\\\\?\\/, '')) === resolve(target)) return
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

const copyRecordSchema = z.record(z.string(), z.string())

function copyHostGeminiFiles(profile: string, userGemini: string): void {
  const recordFile = join(profile, COPY_RECORD)
  const recordText = readTextOrNull(recordFile)
  const record = copyRecordSchema.safeParse(parseJson(recordText))
  const copies = record.success ? record.data : {}
  for (const segments of LINKED_FILES) {
    const key = segments.join('/')
    const copy = join(profile, ...segments)
    try {
      const current = readTextOrNull(copy)
      if (current !== null && current !== '' && current !== copies[key]) {
        delete copies[key]
        continue
      }
      const source = readTextOrNull(join(userGemini, ...segments))
      if (source === null) {
        if (current !== null) unlinkSync(copy)
        delete copies[key]
        continue
      }
      if (current !== source) {
        mkdirSync(dirname(copy), { recursive: true })
        writeFileSync(copy, source)
      }
      copies[key] = source
    } catch (error) {
      log.warn('antigravity_copy_failed', { copy, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const nextRecord = JSON.stringify(copies)
  if (nextRecord === recordText) return
  try {
    writeFileSync(recordFile, nextRecord)
  } catch (error) {
    log.warn('antigravity_copy_record_failed', { recordFile, error: error instanceof Error ? error.message : String(error) })
  }
}

function lstatOrNull(path: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

function statOrNull(path: string): ReturnType<typeof statSync> | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

function readTextOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function readdirOrNull(path: string): string[] | null {
  try {
    return readdirSync(path)
  } catch {
    return null
  }
}

function parseJson(text: string | null): z.core.util.JSONType | undefined {
  if (text === null) return undefined
  try {
    return JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    return undefined
  }
}

const MAX_SKILL_BYTES = 1_000_000
const MAX_SCAN_BYTES = 8_000_000
const MAX_SCAN_ENTRIES = 10_000
const MAX_INHERIT_DEPTH = 10
const READ_CHUNK_BYTES = 1024
const PLUGIN_MANIFESTS = [['.antigravity-plugin', 'plugin.json'], ['.gemini-plugin', 'plugin.json'], ['plugin.json']] as const
const AGENT_PLUGINS_SCHEMA_PREFIX = 'https://agent-plugins.org/schemas/'

const skillsConfigEntrySchema = z.object({ path: z.string(), include_only: z.array(z.string()).nullish(), exclude: z.array(z.string()).nullish() })
const skillsConfigSchema = z.object({ inherits: z.array(skillsConfigEntrySchema).nullish(), entries: z.array(skillsConfigEntrySchema).nullish() })
const pluginManifestSchema = z.object({ $schema: z.string().optional().catch(undefined), skills: z.union([z.string().transform((path) => [path]), z.array(z.string())]).nullish() })
const pluginPreferencesSchema = z.object({ plugins: z.record(z.string(), z.object({ enabled: z.boolean().optional() })).optional() })

type SkillScope = 'global' | 'project'
type ScanMode = 'directory' | 'agent-root' | 'child' | 'manifest'

interface SkillFilter {
  includeGroups: readonly (readonly string[])[]
  excludeNames: readonly string[]
}

const NO_FILTER: SkillFilter = { includeGroups: [], excludeNames: [] }

function matchesFilter(entry: string, filter: SkillFilter): boolean {
  return filter.includeGroups.every((group) => group.includes(entry)) && !filter.excludeNames.includes(entry)
}

function narrowFilter(filter: SkillFilter, entry: z.infer<typeof skillsConfigEntrySchema>): SkillFilter {
  return {
    includeGroups: entry.include_only?.length ? [...filter.includeGroups, entry.include_only] : filter.includeGroups,
    excludeNames: entry.exclude?.length ? [...filter.excludeNames, ...entry.exclude] : filter.excludeNames,
  }
}

function skillPathSortKey(entry: string): string {
  return encodeURI(entry).replace(/[!'()*?#]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
}

function resolveConfigPath(path: string, baseDir: string): string {
  return isAbsolute(path) ? resolve(path) : resolve(baseDir, path)
}

const DASH = 0x2d

function frontmatterEndFinder(): (chunk: Uint8Array) => number | undefined {
  let seen = 0
  let dashes = 0
  let markers = 0
  return (chunk) => {
    for (const byte of chunk) {
      seen += 1
      dashes = byte === DASH ? dashes + 1 : 0
      if (dashes < 3) continue
      dashes = 0
      markers += 1
      if (markers === 2) return seen
    }
    return undefined
  }
}

function parseFrontmatter(text: string, fileName: string): { name: string; description: string } | null {
  const start = text.indexOf('---')
  const end = start === -1 ? -1 : text.indexOf('---', start + 3)
  if (end === -1) return null
  const body = text.slice(start + 3, end)
  const field = (key: string) => {
    const value = new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(body)?.[1]?.trim()
    return value ? value.replace(/^(['"])(.*)\1$/, '$2').trim() || null : null
  }
  const name = field('name') ?? fileName.slice(0, -3)
  return name ? { name, description: field('description') ?? '' } : null
}

class ScanLimitReached extends Error {}

class SkillScan {
  private remainingBytes = MAX_SCAN_BYTES
  private remainingEntries = MAX_SCAN_ENTRIES
  private readonly skills = new Map<string, { scope: SkillScope; command: PluginCommand }>()

  result(): PluginCommandsResult {
    const of = (scope: SkillScope) => [...this.skills.values()].filter((skill) => skill.scope === scope).map((skill) => skill.command).sort((left, right) => left.name.localeCompare(right.name))
    return { global: of('global'), project: of('project') }
  }

  directory(path: string, scope: SkillScope, mode: ScanMode, filter = NO_FILTER, plugin?: string): void {
    const info = statOrNull(path)
    if (info?.isFile() && mode === 'manifest') {
      this.spendEntries(1, path)
      if (matchesFilter(basename(dirname(path)), filter)) this.addSkillFile(path, scope, plugin)
      return
    }
    if (!info?.isDirectory()) return
    const entries = readdirOrNull(path)
    if (!entries) return
    this.spendEntries(entries.length, path)
    const sorted = entries.toSorted()
    const skillFile = sorted.find((entry) => entry.toLowerCase() === 'skill.md')
    if (skillFile !== undefined && mode !== 'agent-root') {
      if (matchesFilter(basename(path), filter)) this.addSkillFile(join(path, skillFile), scope, plugin)
      return
    }
    if (mode === 'child') return
    const children = sorted.filter((entry) => matchesFilter(entry, filter)).map((entry) => ({ entry, key: skillPathSortKey(entry) }))
      .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
    for (const { entry } of children) this.directory(join(path, entry), scope, 'child', NO_FILTER, plugin)
  }

  config(configPath: string, baseDir: string, scope: SkillScope, filter = NO_FILTER, visited: ReadonlySet<string> = new Set(), depth = 0): void {
    if (depth > MAX_INHERIT_DEPTH) return
    const real = this.realPath(configPath)
    if (!real || visited.has(real)) return
    const raw = this.readSmallFile(real)
    if (raw === null) return
    const parsed = skillsConfigSchema.safeParse(parseJson(raw))
    if (!parsed.success) return
    const nextVisited = new Set(visited).add(real)
    for (const inherited of parsed.data.inherits ?? []) {
      const path = resolveConfigPath(inherited.path, baseDir)
      this.config(path, dirname(path), scope, narrowFilter(filter, inherited), nextVisited, depth + 1)
    }
    for (const entry of parsed.data.entries ?? []) this.directory(resolveConfigPath(entry.path, baseDir), scope, 'manifest', narrowFilter(filter, entry))
  }

  plugins(configHome: string): void {
    const folder = join(configHome, 'plugins')
    const plugins = readdirOrNull(folder)
    if (!plugins?.length) return
    const disabled = this.disabledPlugins(join(configHome, 'config.json'))
    for (const plugin of plugins.toSorted()) {
      if (disabled.has(plugin)) continue
      const pluginDirectory = join(folder, plugin)
      if (!statOrNull(pluginDirectory)?.isDirectory()) continue
      const manifestPaths = this.pluginSkillPaths(pluginDirectory)
      if (manifestPaths === null) continue
      this.directory(join(pluginDirectory, 'skills'), 'global', 'directory', NO_FILTER, plugin)
      for (const path of manifestPaths) this.directory(path, 'global', 'manifest', NO_FILTER, plugin)
    }
  }

  private disabledPlugins(file: string): Set<string> {
    const preferences = pluginPreferencesSchema.safeParse(parseJson(this.readSmallFile(file)))
    const plugins = preferences.success ? preferences.data.plugins ?? {} : {}
    return new Set(Object.entries(plugins).filter(([, plugin]) => plugin.enabled === false).map(([name]) => name))
  }

  private pluginSkillPaths(pluginDirectory: string): string[] | null {
    for (const segments of PLUGIN_MANIFESTS) {
      const path = join(pluginDirectory, ...segments)
      if (!statOrNull(path)?.isFile()) continue
      const manifest = pluginManifestSchema.safeParse(parseJson(this.readSmallFile(path)))
      if (!manifest.success) return null
      const { $schema, skills } = manifest.data
      if ($schema?.startsWith(AGENT_PLUGINS_SCHEMA_PREFIX)) return []
      return (skills ?? []).map((entry) => resolve(pluginDirectory, entry))
    }
    return null
  }

  private addSkillFile(file: string, scope: SkillScope, plugin: string | undefined): void {
    const fileName = basename(file)
    if (fileName.toLowerCase() !== 'skill.md' || !fileName.endsWith('.md')) return
    const text = this.readFrontmatter(file)
    if (text === null) return
    const skill = parseFrontmatter(text, fileName)
    if (!skill || this.skills.has(skill.name)) return
    const description = plugin ? [`${plugin}:${skill.name}`, skill.description].filter(Boolean).join(' — ') : skill.description
    this.skills.set(skill.name, { scope, command: { name: skill.name, description, kind: 'skill', path: file } })
  }

  private readFrontmatter(file: string): string | null {
    if (!statOrNull(file)?.isFile()) return null
    const limit = Math.min(MAX_SKILL_BYTES, this.remainingBytes)
    const chunks: Buffer[] = []
    let total = 0
    let end: number | undefined
    const findEnd = frontmatterEndFinder()
    try {
      const descriptor = openSync(file, 'r')
      try {
        while (end === undefined && total <= limit) {
          const chunk = Buffer.alloc(READ_CHUNK_BYTES)
          const length = readSync(descriptor, chunk, 0, READ_CHUNK_BYTES, total)
          if (length === 0) break
          chunks.push(chunk.subarray(0, length))
          total += length
          end = findEnd(chunk.subarray(0, length))
        }
      } finally {
        closeSync(descriptor)
      }
    } catch {
      return null
    }
    this.remainingBytes -= total
    if ((end ?? total) > limit) return this.overLimit(file)
    return Buffer.concat(chunks).toString('utf8', 0, end)
  }

  private readSmallFile(path: string): string | null {
    const info = statOrNull(path)
    if (!info?.isFile()) return null
    if (info.size > Math.min(MAX_SKILL_BYTES, this.remainingBytes)) return this.overLimit(path)
    const text = readTextOrNull(path)
    if (text !== null) this.remainingBytes -= Buffer.byteLength(text, 'utf8')
    return text
  }

  private overLimit(path: string): null {
    if (this.remainingBytes < MAX_SKILL_BYTES) throw new ScanLimitReached(path)
    return null
  }

  private spendEntries(count: number, path: string): void {
    if (count > this.remainingEntries) throw new ScanLimitReached(path)
    this.remainingEntries -= count
  }

  private realPath(path: string): string | null {
    try {
      return realpathSync(path)
    } catch {
      return null
    }
  }
}

export function listAntigravitySkills(workingDirectory: string, profile: string): PluginCommandsResult {
  const scan = new SkillScan()
  const configHome = antigravityProfileFilesHome(profile)
  try {
    scan.directory(join(profile, 'config', 'skills'), 'global', 'directory')
    scan.directory(resolve(workingDirectory, '.gemini', 'skills'), 'project', 'directory')
    scan.directory(join(profile, 'antigravity-cli', 'skills'), 'global', 'directory')
    scan.directory(resolve(workingDirectory, '.agents', 'skills'), 'project', 'agent-root')
    scan.directory(resolve(workingDirectory, '.agent', 'skills'), 'project', 'agent-root')
    scan.config(resolve(workingDirectory, '.agents', 'skills.json'), workingDirectory, 'project')
    scan.config(resolve(workingDirectory, '.agent', 'skills.json'), workingDirectory, 'project')
    scan.config(join(configHome, 'skills.json'), configHome, 'global')
    scan.plugins(configHome)
  } catch (error) {
    if (!(error instanceof ScanLimitReached)) throw error
    log.warn('antigravity_skill_scan_limit', { profile, path: error.message })
  }
  return scan.result()
}
