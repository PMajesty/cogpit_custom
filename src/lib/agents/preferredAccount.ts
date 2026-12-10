import { useCallback, useSyncExternalStore } from "react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { AGENT_KINDS, type AgentKind } from "@/lib/agents"

const changed = new EventTarget()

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
  const read = (key: string | null) => {
    try { return key ? localStorage.getItem(key) ?? "" : "" } catch { return "" }
  }
  function write(key: string, value: string) {
    try { localStorage.setItem(key, value); changed.dispatchEvent(new Event("change")) } catch { /* Storage can be disabled. */ }
  }
  const favoriteValue = useSyncExternalStore(subscribe, () => read(favoriteKey), () => "")
  const defaultValue = useSyncExternalStore(subscribe, () => read(pathKey), () => "")
  const favorites = favoriteValue.split(" ").filter(Boolean)
  const defaultConnection = decodeConnection(defaultValue)
  return {
    favorites, defaultConnection,
    toggleFavorite(key: string) { write(favoriteKey, (favorites.includes(key) ? favorites.filter((favorite) => favorite !== key) : [...favorites, key]).join(" ")) },
    setProjectDefault(key: string) { if (pathKey) write(pathKey, key === defaultValue ? "" : key) },
  }
}

function connectionProjectKey(scope: string, path?: string | null) {
  return path ? `${scope}:project:${path.replace(/\\/g, "/").replace(/\/$/, "")}` : null
}
function decodeConnection(value: string) {
  const [kind, id] = value.split(":")
  return AGENT_KINDS.includes(kind as AgentKind) && id && /^[a-z0-9-]+$/i.test(id) ? { kind: kind as AgentKind, id } : null
}
export function useReadProjectConnection() {
  const scope = useDeviceScopedKey("cogpit-connections")
  return useCallback((path: string | null) => {
    const key = connectionProjectKey(scope, path)
    try { return key ? decodeConnection(localStorage.getItem(key) ?? "") : null } catch { return null }
  }, [scope])
}
