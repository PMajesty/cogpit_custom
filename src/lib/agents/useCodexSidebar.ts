import { useLayoutEffect, useMemo, useSyncExternalStore } from "react"
import { useLocalStorage } from "@/hooks/useLocalStorage"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import type { ActiveSessionInfo } from "@/components/LiveSessions/types"
import { instanceSessionId } from "../../../shared/session/instances"
import { canonicalThreadId } from "./codexSidebarGroups"
import { authFetch, jsonFetch } from "@/lib/auth"
import { getActiveDeviceScope, getActiveIdentity } from "@/lib/device"
import { readError } from "@/lib/httpJson"
import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"

export function useChatPins(data: CodexSidebarData | null) {
  const [choices, setChoices] = useLocalStorage<Record<string, boolean>>(useDeviceScopedKey("chat-pin-choices"), {})
  return useMemo(() => {
    // The first binding owns the pin even while another account runs the thread.
    const original = new Map(data?.switched?.map(chat => [chat.sessionId, instanceSessionId(chat.accounts[0], chat.nativeId)]))
    const idOf = (s: ActiveSessionInfo) => original.get(s.sessionId) ?? (data && canonicalThreadId(s, data)) ?? s.sessionId
    const imported = new Set(data?.pinned)
    const hasPins = imported.size > 0 || Object.keys(choices).length > 0
    return {
      isPinned(s: ActiveSessionInfo) {
        if (!hasPins) return false
        const id = idOf(s)
        return choices[id] ?? imported.has(id)
      },
      onTogglePin(s: ActiveSessionInfo) {
        const id = idOf(s)
        setChoices(current => ({ ...current, [id]: !(current[id] ?? imported.has(id)) }))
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
let flight: { scope: string; promise: Promise<void> } | undefined
function refresh(afterWrite = false): Promise<void> {
  const requestedScope = scope()
  if (!afterWrite && flight?.scope === requestedScope) return flight.promise
  const request = ++latestRequest
  const promise = readSidebar(requestedScope, request).finally(() => {
    if (request === latestRequest) flight = undefined
  })
  flight = { scope: requestedScope, promise }
  return promise
}

async function readSidebar(requestedScope: string, request: number): Promise<void> {
  let value: CodexSidebarData | null = null
  let nextTag: string | null = null
  try {
    const response = await authFetch("/api/codex-sidebar", {
      priority: requestedScope === currentScope ? "auto" : "high",
      headers: etag && requestedScope === currentScope ? { "If-None-Match": etag } : undefined,
    })
    if (response.status === 304) return
    if (response.ok) {
      value = await response.json() as CodexSidebarData | null
      nextTag = response.headers.get("etag")
    } else if (currentScope === requestedScope) return
  } catch {
    // Keep an existing list offline; on the first attempt let the ordinary list take over.
    if (currentScope === requestedScope) return
  }
  if (request !== latestRequest || requestedScope !== scope()) return
  if (currentScope === requestedScope) {
    if (nextTag ? nextTag === etag : value === current) return
    if (value && current && JSON.stringify(value.names) === JSON.stringify(current.names)) value.names = current.names
  }
  currentScope = requestedScope
  etag = nextTag
  current = value
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function refreshCodexSidebar() { return users ? refresh(true) : Promise.resolve() }

export async function addCodexProject(path: string): Promise<void> {
  const response = await jsonFetch("/api/codex-sidebar/projects", { path })
  if (!response.ok) throw new Error(await readError(response, "Could not add project"))
  await refresh(true)
}

/** Undefined until the first request for this account and device settles. */
export function useCodexSidebarSnapshot(): CodexSidebarData | null | undefined {
  const activeScope = scope()
  const data = useSyncExternalStore(subscribe, () => currentScope === activeScope ? current : undefined)
  // Start the read while the surrounding workspace is still measuring its panels.
  useLayoutEffect(() => {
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

export function useCodexSidebar(): CodexSidebarData | null {
  return useCodexSidebarSnapshot() ?? null
}
