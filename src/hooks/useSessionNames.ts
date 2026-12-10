import { instanceSessionId } from "../../shared/session/instances"
import { useCallback, useMemo, useSyncExternalStore } from "react"
import { useNativeSidebar } from "@/lib/agents/nativeNavigation"
import { titleCandidate } from "@/lib/agents/messagePresentation"
import { createNameStore } from "@/lib/nameStore"

interface SessionNamesResult {
  names: Record<string, string>
  rename: (sessionId: string, name: string) => void
}

const store = createNameStore("session-custom-names")

export const rename = store.rename

export function useSessionNames(): SessionNamesResult {
  const names = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const native = useNativeSidebar()
  const nativeNames = native?.names
  const aliases = useMemo(() => {
    const groups = new Map<string, string[]>()
    for (const chat of native?.switched ?? []) {
      const fileIds = chat.fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi) ?? []
      const ids = [...new Set(chat.accounts.flatMap(account => [chat.nativeId, ...fileIds].map(id => instanceSessionId(account, id))))]
      for (const id of ids) groups.set(id, ids)
    }
    return groups
  }, [native?.switched])
  const renameChat = useCallback((id: string, value: string) => {
    for (const key of aliases.get(id) ?? [id]) rename(key, value)
  }, [aliases])
  const combined = useMemo(() => {
    const titles: Record<string, string> = {}
    for (const source of [nativeNames ?? {}, names]) {
      for (const [id, value] of Object.entries(source)) {
        const title = titleCandidate(value)
        if (title) titles[id] = title
      }
    }
    for (const [id, value] of Object.entries(names)) {
      const title = titleCandidate(value)
      if (title) for (const alias of aliases.get(id) ?? []) titles[alias] = title
    }
    return titles
  }, [nativeNames, names, aliases])
  return { names: combined, rename: renameChat }
}
