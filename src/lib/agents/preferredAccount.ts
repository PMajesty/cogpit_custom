import { useCallback, useMemo, useSyncExternalStore } from "react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { AGENT_KINDS, type AgentKind, type ModelOption } from "@/lib/agents"
import { fallbackModelsFor } from "@/lib/agents/models"
import { selectModelOption } from "@/lib/utils"

const changed = new EventTarget()
const memory = new Map<string, string>()

// A blocked or full localStorage must still allow composing and sending a turn.
function read(key: string | null) {
  if (!key) return ""
  try { return memory.get(key) ?? localStorage.getItem(key) ?? "" } catch { return "" }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
    memory.delete(key)
  } catch {
    memory.set(key, value)
  }
  changed.dispatchEvent(new Event("change"))
}

function useValue(key: string | null) {
  return useSyncExternalStore(subscribe, () => read(key), () => "")
}

function useModelKey(kind: AgentKind, instanceId: string) {
  const scope = useDeviceScopedKey("cogpit-connections")
  return `${scope}:model:${kind}:${instanceId}`
}

// A named account starts with a placeholder catalog. Keep the last chosen row's
// reasoning levels until the real list arrives, including provider-specific levels.
export function useRememberedModelOption(kind: AgentKind, instanceId: string, enabled: boolean) {
  const key = useModelKey(kind, instanceId)
  const raw = useValue(enabled ? `${key}:option` : null)
  return useMemo((): ModelOption | null => {
    if (!raw) return null
    try {
      const row = JSON.parse(raw) as ModelOption
      if (typeof row.value !== "string" || typeof row.label !== "string") return null
      const efforts = row.supportedReasoningEfforts
      if (efforts && (!Array.isArray(efforts) || !efforts.every(item =>
        typeof item?.value === "string" && typeof item.label === "string"))) return null
      const { value, label, defaultReasoningEffort, supportsEffort, serviceTiers } = row
      if (serviceTiers && (!Array.isArray(serviceTiers) || !serviceTiers.every(item =>
        typeof item?.value === "string" && typeof item.label === "string"))) return null
      return { value, label, defaultReasoningEffort, supportsEffort, supportedReasoningEfforts: efforts, serviceTiers }
    } catch { return null }
  }, [raw])
}

/** Only explicit picks and server rejections write here, never session hydration. */
export function useNewChatModel(kind: AgentKind, instanceId: string, options?: readonly ModelOption[]) {
  const key = useModelKey(kind, instanceId)
  const saved = useValue(key)
  // Temporary startup lists and failed refreshes must not erase a valid choice.
  const missing = saved && options && options !== fallbackModelsFor(kind) &&
    options.some(option => option.value) && !options.some(option => option.value === saved)
  const model = missing ? "" : saved
  const effortKey = `${key}:effort:${model}`
  const effort = useValue(effortKey)
  const speedKey = `${key}:subagentTier:${model}`
  const subagentTier = useValue(speedKey) || undefined
  const rememberOption = useCallback((value: string) => {
    if (instanceId === "default" || !options) return
    const row = selectModelOption(options, value)
    const snapshot = row && JSON.stringify({
      value, label: value ? row.label : "Provider default", supportsEffort: row.supportsEffort,
      defaultReasoningEffort: row.defaultReasoningEffort,
      serviceTiers: row.serviceTiers?.map(({ value, label }) => ({ value, label })),
      supportedReasoningEfforts: row.supportedReasoningEfforts?.map(({ value, label }) => ({ value, label })),
    })
    if (read(`${key}:option`) !== (snapshot ?? "")) write(`${key}:option`, snapshot ?? "")
  }, [key, instanceId, options])
  const setModel = useCallback((next: string | ((current: string) => string)) => {
    const current = read(key)
    const value = typeof next === "function" ? next(current) : next
    if (value === current) return
    rememberOption(value)
    write(key, value)
  }, [key, rememberOption])
  const setEffort = useCallback((value: string) => {
    rememberOption(model)
    write(effortKey, value)
  }, [effortKey, model, rememberOption])
  const setSubagentTier = useCallback((value: string | undefined) => {
    rememberOption(model)
    write(speedKey, value ?? "")
  }, [speedKey, model, rememberOption])
  return { model, effort, subagentTier, setModel, setEffort, setSubagentTier }
}

function subscribe(notify: () => void) {
  changed.addEventListener("change", notify)
  window.addEventListener("storage", notify)
  return () => {
    changed.removeEventListener("change", notify)
    window.removeEventListener("storage", notify)
  }
}

/** Unset and explicitly choosing "default" are different for named projects. */
export function usePreferredAccount() {
  const scope = useDeviceScopedKey("cogpit-preferred-agent-account")
  const read = useCallback((kind: AgentKind): string | null => {
    try {
      const value = localStorage.getItem(`${scope}:${kind}`)
      return value && /^[A-Za-z0-9-]+$/.test(value) ? value : null
    } catch {
      return null
    }
  }, [scope])
  const remember = useCallback((kind: AgentKind, instanceId: string) => {
    try {
      localStorage.setItem(`${scope}:${kind}`, instanceId)
      changed.dispatchEvent(new Event("change"))
    } catch {
      // Storage may be disabled. The explicit switch can still continue.
    }
  }, [scope])
  return { read, remember }
}

export function usePreferredAccountSelection(kind: AgentKind) {
  const { read, remember } = usePreferredAccount()
  const snapshot = useCallback(() => read(kind), [read, kind])
  const instanceId = useSyncExternalStore(subscribe, snapshot, () => null)
  return { instanceId, remember }
}

export function useConnectionPreferences(projectPath?: string | null) {
  const scope = useDeviceScopedKey("cogpit-connections")
  const pathKey = connectionProjectKey(scope, projectPath)
  const favoriteKey = `${scope}:favorites`
  const favoriteValue = useValue(favoriteKey)
  const defaultValue = useValue(pathKey)
  const lastValue = useValue(`${scope}:last`)
  const favorites = favoriteValue.split(" ").filter(Boolean)
  const defaultConnection = decodeConnection(defaultValue)
  return {
    favorites, defaultConnection, lastConnection: decodeConnection(lastValue),
    rememberConnection(key: string) { write(`${scope}:last`, key) },
    toggleFavorite(key: string) { write(favoriteKey, (favorites.includes(key) ? favorites.filter((favorite) => favorite !== key) : [...favorites, key]).join(" ")) },
    setProjectDefault(key: string) { if (pathKey) write(pathKey, key === defaultValue ? "" : key) },
  }
}

function connectionProjectKey(scope: string, path?: string | null) {
  return path ? `${scope}:project:${path.replace(/\\/g, "/").replace(/\/$/, "")}` : null
}
function decodeConnection(value: string) {
  const [kind, id, extra] = value.split(":")
  return extra === undefined && AGENT_KINDS.includes(kind as AgentKind) && id && /^[a-z0-9-]+$/i.test(id) ? { kind: kind as AgentKind, id } : null
}
export function useReadProjectConnection() {
  const scope = useDeviceScopedKey("cogpit-connections")
  return useCallback((path: string | null) => {
    if (!path) return null
    return decodeConnection(read(connectionProjectKey(scope, path))) ?? decodeConnection(read(`${scope}:last`))
  }, [scope])
}
