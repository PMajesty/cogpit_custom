import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { isDeepStrictEqual } from "node:util"
import { JSON_SCHEMA, load } from "js-yaml"
import type { QCodeChange, QCodeStatus } from "../../shared/contracts/qcode"
import { writeOwnerOnlyText } from "../atomicJsonFile"
import { sha256Hex } from "../lib/sha256"
import { OrchestrationError } from "../orchestration/store"
import { modelKey, readQCodeQuota, verifyQCodeKey } from "./qcodeQuota"
import { protectQCodeData } from "./qcodeWindows"

interface SavedKey {
  key: string
  label: string
  token?: string
  planId?: string
}

const keyId = (key: string) => sha256Hex(key).slice(0, 24)
const validLabel = (label: unknown): label is string =>
  typeof label === "string" && label.length <= 48 && !/(?:cr|qot)_[\w-]+|[\r\n]/i.test(label)

const endpoints = new Map([
  ["claude", "api"], ["codex", "openai"], ["gemini", "gemini"], ["openai-compatibility", "openai/v1"],
])

interface Gateway {
  server: { host: string; port: number }
  access: { "api-keys": string[] }
  requests?: { "proxy-url"?: string }
  "api-keys": Record<string, { "base-url": string; keys: { "api-key": string }[] }[]>
}

// The local adapter owns a single upstream key, often shared with a YAML anchor.
// Never edit an unrelated adapter, another profile's access token, or a pool of keys.
export function qcodeGateway(source: string, access: unknown) {
  const config = load(source, { schema: JSON_SCHEMA }) as Gateway
  const unsupported = new OrchestrationError(409, "Check the local QCode gateway and its connection settings.")
  if (config?.server?.host !== "127.0.0.1" || config.server.port !== 19542 ||
      typeof access !== "string" || !access || !Array.isArray(config.access?.["api-keys"]) ||
      !config.access["api-keys"].includes(access)) throw unsupported

  const groups = config["api-keys"]
  const key = groups?.codex?.[0]?.keys?.[0]?.["api-key"]
  if (typeof key !== "string" || !modelKey.test(key) || key === access) throw unsupported
  for (const [kind, providers] of Object.entries(groups)) {
    const path = endpoints.get(kind)
    if (!path || !Array.isArray(providers) || providers.length !== 1 ||
        providers[0]?.["base-url"] !== `https://api.qcode.cc/${path}` ||
        providers[0].keys?.length !== 1 || providers[0].keys[0]?.["api-key"] !== key) throw unsupported
  }

  return {
    key, proxy: config.requests?.["proxy-url"],
    replace(next: string) {
      if (!modelKey.test(next)) throw unsupported
      const updated = source.replaceAll(key, next)
      for (const providers of Object.values(groups)) providers[0].keys[0]["api-key"] = next
      // Keep anchors, formatting and custom models verbatim. Check all other fields.
      if (!isDeepStrictEqual(config, load(updated, { schema: JSON_SCHEMA }))) throw unsupported
      return updated
    },
  }
}

async function savedKeys(file: string, current: string) {
  const bytes = await readFile(file, "utf8").catch(error => {
    if (error.code === "ENOENT") return null
    throw error
  })
  const keys: SavedKey[] = bytes === null ? [] : JSON.parse(await protectQCodeData("Unprotect", bytes))
  if (!Array.isArray(keys) || keys.some(item => typeof item?.key !== "string" || !modelKey.test(item.key) || !validLabel(item.label))) {
    throw new OrchestrationError(409, "The saved QCode key list is invalid. No keys were changed.")
  }
  if (!keys.some(item => item.key === current)) keys.unshift({ key: current, label: "" })
  return keys
}

async function describe(keys: SavedKey[], active: SavedKey): Promise<QCodeStatus> {
  const status: QCodeStatus = {
    activeId: keyId(active.key),
    keys: keys.map(({ key, label }) => ({ id: keyId(key), label: `${label || "QCode"} · ••••${key.slice(-4)}` })),
    linked: !!active.token,
    planId: active.planId,
  }
  if (active.token) {
    try { status.quota = await readQCodeQuota(active.token) }
    catch (error) {
      status.quotaError = error instanceof OrchestrationError ? error.message : "QCode quota is unavailable."
    }
  }
  return status
}

let changing = false

/** The Windows gateway is shared across QCode chats. It watches config.yaml for changes. */
export async function qcodeKeys(home: string, change?: QCodeChange, expectedId?: string): Promise<QCodeStatus> {
  if (change && changing) throw new OrchestrationError(409, "QCode settings are being updated. Try again shortly.")
  if (change) changing = true
  try {
    const root = join(homedir(), ".local", "share", "cogpit-qcode")
    const file = join(root, "config.yaml")
    const vault = join(root, "cogpit-keys.dpapi")
    const source = await readFile(file, "utf8")
    const auth = JSON.parse(await readFile(join(home, "auth.json"), "utf8"))
    const gateway = qcodeGateway(source, auth.OPENAI_API_KEY)
    const keys = await savedKeys(vault, gateway.key)
    const active = keys.find(item => item.key === gateway.key)!
    if (!change) return await describe(keys, active)
    const stale = new OrchestrationError(409, "The active QCode key changed. Refresh and try again.")
    if (keyId(active.key) !== expectedId) throw stale

    let next = active
    switch (change.action) {
      case "add": {
        const key = typeof change.key === "string" ? change.key.trim() : ""
        if (!modelKey.test(key)) throw new OrchestrationError(400, "Enter a QCode API key starting with cr_.")
        if (!validLabel(change.label)) throw new OrchestrationError(400, "Use a short name without credentials.")
        if (keys.some(item => item.key === key)) throw new OrchestrationError(409, "This API key is already in your list.")
        next = { key, label: change.label.trim() }
        keys.push(next)
        break
      }
      case "select":
      case "forget": {
        const index = keys.findIndex(item => keyId(item.key) === change.id)
        if (index < 0 || keys[index] === active) throw new OrchestrationError(400, "Choose another saved key.")
        if (change.action === "forget") keys.splice(index, 1)
        else next = keys[index]
        break
      }
      case "token": {
        const token = typeof change.token === "string" ? change.token.trim() : ""
        const { plans } = await readQCodeQuota(token)
        active.token = token
        active.planId = plans.length === 1 ? plans[0].id : undefined
        break
      }
      case "plan": {
        if (!active.token) throw stale
        const { plans } = await readQCodeQuota(active.token)
        if (plans.filter(plan => plan.id === change.id).length !== 1) throw stale
        active.planId = change.id
        break
      }
      case "unlink":
        delete active.token
        delete active.planId
        break
      default: throw new OrchestrationError(400, "Unknown QCode settings action.")
    }

    const updated = next === active ? null : gateway.replace(next.key)
    if (updated) await verifyQCodeKey(next.key, gateway.proxy)
    const encrypted = await protectQCodeData("Protect", JSON.stringify(keys))
    if (await readFile(file, "utf8") !== source) throw stale
    // Save both keys first. The gateway file is always the source of truth for the active key.
    await writeOwnerOnlyText(vault, encrypted, 0o600, { durable: true })
    if (updated) {
      await writeOwnerOnlyText(file, updated, 0o600, { durable: true })
      await wait(500) // Allow the local proxy's debounced configuration reload before returning.
    }
    return await describe(keys, next)
  } catch (error) {
    if (error instanceof OrchestrationError) throw error
    // YAML, filesystem and child process errors may quote secrets.
    throw new OrchestrationError(500, "Cannot access QCode settings. Check the gateway and your Windows profile.")
  } finally { if (change) changing = false }
}
