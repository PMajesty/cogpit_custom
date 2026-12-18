import { writeOwnerOnlyJson } from "../atomicJsonFile"
import { parse as parseToml } from "smol-toml"
import { randomUUID } from "node:crypto"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { AGENT_KINDS, descriptorFor, type AgentKind } from "../../shared/session/agent-descriptors"
import type { ModelContextLimits, ProviderInstance } from "../../shared/contracts/orchestration"
import { agentHomeDir, getDataRoot } from "../config"
import { orchestrationStore } from "../orchestration/storage"
import { OrchestrationError } from "../orchestration/store"
import { findExecutableOnPath } from "../lib/binaryResolver"
import { providerInstanceEnvironment } from "./instanceRuntime"

interface ProviderDescription {
  provider?: "refuseless" | "qcode"
  teamHost?: string
  localQCode?: boolean
  modelLimits?: Record<string, ModelContextLimits>
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

// Read only this account's known catalog. Never expose instructions or the
// rest of the model record to clients, or follow arbitrary TOML paths.
async function qcodeLimits(home: string, config: Record<string, unknown>) {
  const path = resolve(home, "qcode-models.json")
  if (typeof config.model_catalog_json !== "string" || resolve(config.model_catalog_json) !== path) return
  const catalog = JSON.parse(await readFile(path, "utf8"))
  if (!Array.isArray(catalog?.models)) return
  const limits: Record<string, ModelContextLimits> = Object.create(null)
  for (const model of catalog.models) {
    if (typeof model?.slug !== "string" || !positive(model.context_window)) continue
    const maximum = positive(model.max_context_window) ? model.max_context_window : model.context_window
    const autoCompact = config.model_auto_compact_token_limit ?? model.auto_compact_token_limit
    limits[model.slug] = {
      window: model.context_window, maximum,
      ...(positive(autoCompact) && { autoCompact }),
    }
    if (model.slug === config.model) limits[""] = limits[model.slug]
  }
  return limits
}

// A native switch links the entire history. Check both profiles again on the
// host in case the picker is stale or a custom endpoint has been configured.
export async function isNativeAccount(agent: AgentKind, id: string) {
  const instance = id === "default" ? null : providerInstance(id)
  const home = instance?.homeDir ?? agentHomeDir(agent)
  const read = async (name: string) => readFile(join(home, name), "utf8").catch(error => {
    if (error.code === "ENOENT") return ""
    throw new OrchestrationError(409, "Could not verify the account configuration")
  })
  let config: Record<string, unknown>
  try { config = parseToml(await read("config.toml")) }
  catch {
    // A TOML error can quote a line containing credentials.
    throw new OrchestrationError(409, "Could not verify the account configuration")
  }
  const profiles = config.profiles as Record<string, Record<string, unknown>> | undefined
  const profile = typeof config.profile === "string" ? profiles?.[config.profile] : undefined
  if ((instance && instance.agent !== agent) || (await read("refuseless-provider")).trim()) return false
  return ![config, profile].some(value => value && ((value.model_provider !== undefined && value.model_provider !== "openai") || value.openai_base_url))
}

export async function requireNativeAccount(agent: AgentKind, id: string) {
  if (!await isNativeAccount(agent, id)) {
    throw new OrchestrationError(409, "Full history is only available between native accounts")
  }
}

export async function configuredModelProvider(instance: ProviderInstance): Promise<ProviderDescription> {
  if (instance.agent !== "codex") return {}
  const marker = await readFile(join(instance.homeDir, "refuseless-provider"), "utf8").catch(() => "")
  if (marker.trim() === "refuseless") return { provider: "refuseless" }
  try {
    const config = parseToml(await readFile(join(instance.homeDir, "config.toml"), "utf8"))
    if (config.model_provider === "qcode") {
      const base = (config.model_providers as { qcode?: { base_url?: unknown } } | undefined)?.qcode?.base_url
      const teamHost = typeof base === "string" ? /^https:\/\/(e-[a-z0-9-]+\.qcode\.cc)\/openai(?:\/v1)?\/?$/.exec(base.toLowerCase())?.[1] : undefined
      const localQCode = process.platform === "win32" && !process.env.COGPIT_QCODE_WORKSPACE &&
        typeof base === "string" && /^http:\/\/127\.0\.0\.1:1954[23]\/v1\/?$/.test(base)
      const modelLimits = await qcodeLimits(instance.homeDir, config).catch(() => undefined)
      return { provider: "qcode", ...(localQCode && { localQCode }), ...(teamHost && { teamHost }), ...(modelLimits && { modelLimits }) }
    }
  } catch { /* Missing or invalid config does not identify a gateway. */ }
  return {}
}

// The Team guide and product page name different base paths. Try the CLI guide
// first and fall back only when that path is absent, never on auth/quota errors.
const QCODE_TEAM_BASES = ["/openai", "/openai/v1"] as const

/** Fixed smoke prompt; no project data leaves the host. */
export async function probeQCodeTeam(value: unknown, request = fetch) {
  const { host, key } = qcodeTeamProfile(value)
  const signal = AbortSignal.timeout(12_000)
  for (const base of QCODE_TEAM_BASES) {
    const response = await request(`https://${host}${base}/responses`, {
      method: "POST", redirect: "error", signal,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "gpt-6.2-sol", input: "Reply OK.", reasoning: { effort: "low" }, max_output_tokens: 32, store: false }),
    }).catch(() => { throw new OrchestrationError(502, "QCode Team endpoint could not be reached") })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 404 || response.status === 405) continue
      if (response.status === 401 || response.status === 403) throw new OrchestrationError(400, "QCode rejected the key or Responses access")
      if (response.status === 402 || response.status === 429) throw new OrchestrationError(400, "QCode reported a rate or usage limit")
      throw new OrchestrationError(400, `QCode Responses check failed (HTTP ${response.status})`)
    }
    if (!/^application\/json\b/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel()
      throw new OrchestrationError(502, "QCode did not return a Responses API result")
    }
    const result = await response.json().catch(() => null) as { object?: unknown; error?: unknown; status?: unknown } | null
    if (result?.object !== "response" || result.error || !["completed", "incomplete"].includes(String(result.status))) throw new OrchestrationError(502, "QCode did not return a Responses API result")
    return base
  }
  throw new OrchestrationError(400, "No QCode Responses route was found on this team hostname")
}

export function qcodeTeamProfile(value: unknown, base: typeof QCODE_TEAM_BASES[number] = QCODE_TEAM_BASES[0]): { host: string; key: string; toml: string } {
  const { host: rawHost, key } = (value ?? {}) as { host?: unknown; key?: unknown }
  const host = typeof rawHost === "string" ? rawHost.trim().toLowerCase() : ""
  if (!/^e-[a-z0-9](?:[a-z0-9-]{0,59}[a-z0-9])?\.qcode\.cc$/.test(host)) throw new OrchestrationError(400, "Enter the QCode Team hostname, for example e-yourteam.qcode.cc")
  if (typeof key !== "string" || !/^cr_[A-Za-z0-9_-]{8,256}$/.test(key)) throw new OrchestrationError(400, "Enter a valid QCode Team API key")
  const toml = [
    'cli_auth_credentials_store = "file"', 'model_provider = "qcode"', 'model = "gpt-6.2-sol"', 'model_reasoning_effort = "high"', 'model_reasoning_summary = "auto"', '',
    '[model_providers.qcode]', 'name = "QCode"', `base_url = "https://${host}${base}"`,
    'wire_api = "responses"', 'requires_openai_auth = true', '',
  ].join("\n")
  return { host, key, toml }
}

/**
 * The variables that point an agent CLI at a provider-account instance's own
 * home and config folders, from the same builder its worker uses, so a login
 * run with them lands where that instance's sessions look for it.
 */
export function instanceAuthEnvironment(instance: ProviderInstance): Record<string, string> {
  const env = providerInstanceEnvironment(instance, process.env.COGPIT_ORCHESTRATION_ROOT || getDataRoot())
  const descriptor = descriptorFor(instance.agent)
  const keys = ["HOME", ...(process.platform === "win32" ? ["USERPROFILE"] : []), "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", descriptor.cli.homeEnvVar, descriptor.cli.bundledBySdk ? "CLAUDE_CONFIG_DIR" : null, ...Object.keys(descriptor.cli.instanceEnv ?? {})].filter((key): key is string => key !== null)
  return Object.fromEntries(keys.flatMap((key) => env[key] ? [[key, env[key]!]] : []))
}

export function providerInstances(): ProviderInstance[] { return process.env.COGPIT_AGENT_WORKER === "1" ? [] : orchestrationStore().instances().filter((instance) => !instance.retired) }
export function providerInstance(id: string): ProviderInstance {
  const found = providerInstances().find((instance) => instance.id === id)
  if (!found) throw new OrchestrationError(404, "Provider instance not found")
  return found
}
export async function createProviderInstance(input: { agent?: unknown; label?: unknown; executable?: unknown; args?: unknown; qcodeTeam?: { host?: unknown; key?: unknown } }): Promise<ProviderInstance> {
  if (!AGENT_KINDS.includes(input.agent as AgentKind) || typeof input.label !== "string" || !input.label.trim() || input.label.length > 80) throw new OrchestrationError(400, "An agent and a label of 1–80 characters are required")
  if (input.args !== undefined && (!Array.isArray(input.args) || input.args.length > 32 || !input.args.every((arg) => typeof arg === "string" && arg.length <= 4096 && !arg.includes("\0")))) throw new OrchestrationError(400, "args must contain up to 32 plain arguments")
  const descriptor = descriptorFor(input.agent as AgentKind)
  if (input.qcodeTeam !== undefined && descriptor.kind !== "codex") throw new OrchestrationError(400, "QCode Team setup is available for the Codex Responses route")
  let executable: string | undefined
  if (input.executable !== undefined && input.executable !== "") {
    if (typeof input.executable !== "string" || input.executable.includes("\0")) throw new OrchestrationError(400, "Invalid executable")
    executable = findExecutableOnPath(input.executable) ?? undefined
    if (!executable) throw new OrchestrationError(400, "Executable was not found on this server")
  }
  if (descriptor.kind === "acp" && !executable) throw new OrchestrationError(400, "An ACP executable is required")
  if (descriptor.kind !== "acp" && (input.args as string[] | undefined)?.length) throw new OrchestrationError(400, "Custom arguments are supported for ACP instances")
  const gateway = input.qcodeTeam === undefined ? undefined : qcodeTeamProfile(input.qcodeTeam, await probeQCodeTeam(input.qcodeTeam))
  const id = randomUUID()
  const homeDir = join(process.env.COGPIT_ORCHESTRATION_ROOT || getDataRoot(), "provider-instances", id)
  await mkdir(homeDir, { recursive: true, mode: 0o700 })
  if (process.platform !== "win32") await chmod(homeDir, 0o700)
  const instance: ProviderInstance = { id, agent: descriptor.kind, label: input.label.trim(), homeDir, executable, args: input.args as string[] | undefined, createdAt: Date.now() }
  await writeFile(join(homeDir, "config.json"), JSON.stringify({ providerInstance: { id, agent: descriptor.kind }, claudeDir: homeDir, claudeDirIsPlaceholder: descriptor.cli.homeIsDiscoverable, ...(descriptor.cli.bundledBySdk && executable ? { agentExecutable: { source: "custom", path: executable } } : {}) }), { mode: 0o600 })
  if (descriptor.kind === "codex") {
    await writeFile(join(homeDir, "config.toml"), gateway?.toml ?? 'cli_auth_credentials_store = "file"\n', { mode: 0o600, flag: "wx" })
    if (gateway) await writeOwnerOnlyJson(join(homeDir, "auth.json"), { OPENAI_API_KEY: gateway.key })
  }
  orchestrationStore().putInstance(instance)
  return instance
}
