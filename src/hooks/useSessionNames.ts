import { useMemo, useSyncExternalStore } from "react"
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
  const combined = useMemo(() => {
    const titles: Record<string, string> = {}
    for (const source of [nativeNames ?? {}, names]) {
      for (const [id, value] of Object.entries(source)) {
        const title = titleCandidate(value)
        if (title) titles[id] = title
      }
    }
    return titles
  }, [nativeNames, names])
  return { names: combined, rename }
}
