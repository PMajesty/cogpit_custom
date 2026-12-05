import { useCallback, useSyncExternalStore } from "react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import type { AgentKind } from "@/lib/agents"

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
