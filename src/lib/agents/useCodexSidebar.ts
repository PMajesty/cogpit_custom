import { useEffect, useSyncExternalStore } from "react"
import { authFetch } from "@/lib/auth"
import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"

let current: CodexSidebarData | null = null
let users = 0
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
async function refresh(): Promise<void> {
  try {
    const response = await authFetch("/api/codex-sidebar")
    if (!response.ok) return
    const value = await response.json() as CodexSidebarData | null
    if (JSON.stringify(value) === JSON.stringify(current)) return
    if (value && current && JSON.stringify(value.names) === JSON.stringify(current.names)) value.names = current.names
    current = value
    for (const listener of listeners) listener()
  } catch { /* The ordinary Cogpit sidebar remains available offline. */ }
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useCodexSidebar(): CodexSidebarData | null {
  const data = useSyncExternalStore(subscribe, () => current)
  useEffect(() => {
    if (users++ === 0) { void refresh(); timer = setInterval(() => void refresh(), 5000) }
    return () => { if (--users === 0) clearInterval(timer) }
  }, [])
  return data
}
