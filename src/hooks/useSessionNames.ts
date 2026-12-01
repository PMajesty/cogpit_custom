import { useMemo, useSyncExternalStore } from "react"
import { useNativeSidebar } from "@/lib/agents/nativeNavigation"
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
  const combined = useMemo(() => ({ ...nativeNames, ...names }), [nativeNames, names])
  return { names: combined, rename }
}
