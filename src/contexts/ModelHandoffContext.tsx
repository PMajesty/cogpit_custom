import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react"
import type { ModelHandoffChange } from "../../shared/contracts/modelHandoff"

const EMPTY: ModelHandoffChange[] = []
export const ModelHandoffChanges = createContext<ModelHandoffChange[]>(EMPTY)
const PublishChanges = createContext<((sessionId: string, changes: ModelHandoffChange[]) => void) | null>(null)

/** Reuses the handoff control's status stream for response attribution. */
export function ModelHandoffProvider({ sessionId, children }: { sessionId: string | null; children: ReactNode }) {
  const [stored, setStored] = useState<{ sessionId: string; changes: ModelHandoffChange[] }>()
  const publish = useCallback((id: string, changes: ModelHandoffChange[]) => {
    setStored(previous => previous?.sessionId === id && JSON.stringify(previous.changes) === JSON.stringify(changes)
      ? previous : { sessionId: id, changes })
  }, [])
  const changes = stored?.sessionId === sessionId ? stored.changes : EMPTY
  return <PublishChanges.Provider value={publish}><ModelHandoffChanges.Provider value={changes}>{children}</ModelHandoffChanges.Provider></PublishChanges.Provider>
}

export function usePublishModelChanges() { return useContext(PublishChanges) }

export function useResponseModel(turnId: string | undefined, timestamp: string | undefined, fallback: string | null) {
  const changes = useContext(ModelHandoffChanges)
  return useMemo(() => {
    if (!turnId || !timestamp) return fallback
    const nativeId = turnId.split("@", 1)[0]
    const time = Date.parse(timestamp)
    return changes.findLast(change => change.turnId === nativeId && (!change.at || Date.parse(change.at) <= time))?.model ?? fallback
  }, [changes, turnId, timestamp, fallback])
}
