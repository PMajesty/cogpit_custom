import { useEffect, useMemo, useSyncExternalStore } from "react"
import { useLocalStorage } from "@/hooks/useLocalStorage"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import type { ActiveSessionInfo } from "@/components/LiveSessions/types"
import { canonicalThreadId } from "./codexSidebarGroups"
import { authFetch, jsonFetch } from "@/lib/auth"
import { readError } from "@/lib/httpJson"
import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"

export function useChatPins(data: CodexSidebarData | null) {
  const [choices, setChoices] = useLocalStorage<Record<string, boolean>>(useDeviceScopedKey("chat-pin-choices"), {})
  return useMemo(() => {
    const idOf = (s: ActiveSessionInfo) => (data && canonicalThreadId(s.fileName, data)) ?? s.sessionId
    const imported = (id: string) => data?.pinned.includes(id) ?? false
    return {
      isPinned(s: ActiveSessionInfo) {
        const id = idOf(s)
        return choices[id] ?? imported(id)
      },
      onTogglePin(s: ActiveSessionInfo) {
        const id = idOf(s)
        setChoices(current => ({ ...current, [id]: !(current[id] ?? imported(id)) }))
      },
    }
  }, [choices, data, setChoices])
}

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
export async function addCodexProject(path: string): Promise<void> {
  const response = await jsonFetch("/api/codex-sidebar/projects", { path })
  if (!response.ok) throw new Error(await readError(response, "Could not add project"))
  await refresh()
}

export function useCodexSidebar(): CodexSidebarData | null {
  const data = useSyncExternalStore(subscribe, () => current)
  useEffect(() => {
    if (users++ === 0) { void refresh(); timer = setInterval(() => void refresh(), 5000) }
    return () => { if (--users === 0) clearInterval(timer) }
  }, [])
  return data
}
