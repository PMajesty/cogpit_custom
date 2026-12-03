import { useEffect, useMemo, useSyncExternalStore } from "react"
import { useLocalStorage } from "@/hooks/useLocalStorage"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import type { ActiveSessionInfo } from "@/components/LiveSessions/types"
import { canonicalThreadId } from "./codexSidebarGroups"
import { authFetch, jsonFetch } from "@/lib/auth"
import { getActiveDeviceScope, getActiveIdentity } from "@/lib/device"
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
const scope = () => JSON.stringify([getActiveDeviceScope(), getActiveIdentity()])
let currentScope = ""
let etag: string | null = null
let latestRequest = 0
let pollingScope = ""
let users = 0
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
async function refresh(): Promise<void> {
  try {
    const requestedScope = scope()
    const request = ++latestRequest
    const response = await authFetch("/api/codex-sidebar", {
      headers: etag && requestedScope === currentScope ? { "If-None-Match": etag } : undefined,
    })
    if (!response.ok) return
    const value = await response.json() as CodexSidebarData | null
    if (request !== latestRequest || requestedScope !== scope()) return
    const nextTag = response.headers.get("etag")
    if (currentScope === requestedScope && (nextTag ? nextTag === etag : value === current)) return
    currentScope = requestedScope
    etag = nextTag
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
  const activeScope = scope()
  const data = useSyncExternalStore(subscribe, () => currentScope === activeScope ? current : null)
  useEffect(() => {
    if (users++ === 0) {
      timer = setInterval(() => { if (!document.hidden) void refresh() }, 5000)
      pollingScope = ""
    }
    if (pollingScope !== activeScope) {
      pollingScope = activeScope
      void refresh()
    }
    return () => { if (--users === 0) clearInterval(timer) }
  }, [activeScope])
  return data
}
