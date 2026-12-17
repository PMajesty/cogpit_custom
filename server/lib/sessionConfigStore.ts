import { mkdir, readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { writeOwnerOnlyJson } from "../atomicJsonFile"
import { dirs } from "../dirs"
import lockfile from "proper-lockfile"
import { curiosityLevel, type CuriousSession } from "../../shared/curiousMode"
import { instanceSessionId, splitInstanceSessionId } from "../../shared/session/instances"

/**
 * Per-session UI configuration (model, effort, permission mode, MCP selection
 * …) kept as `dirs.SESSION_CONFIG_DIR/<key>.json`. Keys are a session's
 * `<sessionId>.jsonl` or a project dirName. Changes to one key are written one
 * at a time, so writers never lose each other's fields.
 */

export type SessionConfig = Record<string, unknown>

/** The key a session's own config is kept under. */
export function sessionConfigKey(sessionId: string): string {
  const account = process.env.COGPIT_AGENT_WORKER === "1" ? process.env.COGPIT_AGENT_INSTANCE_ID : undefined
  return `${account ? instanceSessionId(account, splitInstanceSessionId(sessionId).nativeId) : sessionId}.jsonl`
}

function configDirectory(): string {
  return process.env.COGPIT_AGENT_WORKER === "1" && process.env.COGPIT_ORCHESTRATION_ROOT
    ? join(process.env.COGPIT_ORCHESTRATION_ROOT, "session-config") : dirs.SESSION_CONFIG_DIR
}

function configFilePath(key: string): string {
  return join(configDirectory(), `${key}.json`)
}

/** Recover sidebar indicators from the same settings the chat reads after restart. */
export async function listCuriousSessions(): Promise<CuriousSession[]> {
  let names: string[]
  try { names = await readdir(configDirectory()) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
  const keys = names.filter(name => name.endsWith(".jsonl.json")).map(name => name.slice(0, -5))
  const enabled: CuriousSession[] = []
  for (let i = 0; i < keys.length; i += 32) {
    await Promise.all(keys.slice(i, i + 32).map(async key => {
      const level = curiosityLevel((await readSessionConfig(key)).curiousMode)
      if (level && level !== "off") enabled.push({ sessionId: key.slice(0, -6), level })
    }))
  }
  return enabled
}

export async function readSessionConfig(key: string): Promise<SessionConfig> {
  try {
    const parsed: unknown = JSON.parse(await readFile(configFilePath(key), "utf-8"))
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as SessionConfig
  } catch {
    // Missing or corrupted file — treat as empty config.
  }
  return {}
}

/** A write to one key's config: what it held before and after, and the fields whose value moved. */
export interface SessionConfigUpdate {
  before: SessionConfig
  config: SessionConfig
  changed: string[]
}

const writes = new Map<string, Promise<unknown>>()

function inTurn<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const result = (writes.get(key) ?? Promise.resolve()).then(operation)
  const settled = result.catch(() => {})
  writes.set(key, settled)
  void settled.then(() => {
    if (writes.get(key) === settled) writes.delete(key)
  })
  return result
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Merge the patch `change` makes of the stored config into it and write the
 * result, when it moved a field; a field set to null is removed. `change` runs
 * in turn with every other write to the key, so it sees what they left.
 */
export function updateSessionConfig(key: string, change: (stored: SessionConfig) => SessionConfig): Promise<SessionConfigUpdate> {
  return inTurn(key, async () => {
    await mkdir(configDirectory(), { recursive: true })
    // The UI server and account workers share a scoped key. A process-local
    // queue alone cannot prevent one from overwriting the other's fields.
    const release = await lockfile.lock(configFilePath(key), { realpath: false, retries: { retries: 50, minTimeout: 10, maxTimeout: 100 }, stale: 10000 })
    try {
      const before = await readSessionConfig(key)
      const config: SessionConfig = { ...before, ...change(before) }
      for (const [field, value] of Object.entries(config)) {
        if (value === null) delete config[field]
      }
      const fields = new Set([...Object.keys(before), ...Object.keys(config)])
      const changed = [...fields].filter((field) => !sameValue(before[field], config[field]))
      if (changed.length > 0) {
        await writeOwnerOnlyJson(configFilePath(key), config)
      }
      return { before, config, changed }
    } finally { await release() }
  })
}

/** OFF and its cancellation travel in the same durable write. */
export function setAutomaticHandoff(key: string, enabled: boolean): Promise<SessionConfigUpdate> {
  return updateSessionConfig(key, (stored) => {
    const receipt = stored.modelHandoffReceipt
    return {
      automaticHandoff: enabled,
      ...(!enabled && receipt && typeof receipt === "object" && !Array.isArray(receipt)
        ? { modelHandoffReceipt: { ...receipt, cancelled: true, phase: (receipt as SessionConfig).holdingContinuation || (receipt as SessionConfig).phase === "error" ? "error" : "stopped" } }
        : {}),
    }
  })
}
