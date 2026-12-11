import { createContext, useContext, useMemo, type ReactNode } from "react"
import { Compass, History } from "lucide-react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { useStatusList } from "@/hooks/useWatchdogList"
import { curiousChanged, curiousColor, recapColor, useRecapActive } from "@/lib/chatModeStatus"
import { WatchdogBadge, WatchdogBadges } from "./WatchdogBadge"

const CuriousSessions = createContext<ReadonlySet<string>>(new Set())

export function ChatStatusProvider({ children }: { children: ReactNode }) {
  const { items } = useStatusList<string>("/api/curious-mode/?summary=1", curiousChanged, "Curious status unavailable")
  const sessions = useMemo(() => new Set(items), [items])
  return <CuriousSessions.Provider value={sessions}><WatchdogBadges>{children}</WatchdogBadges></CuriousSessions.Provider>
}

export function ChatStatusBadges({ sessionId }: { sessionId: string }) {
  const curious = useContext(CuriousSessions).has(sessionId)
  const key = useDeviceScopedKey(sessionId)
  const recap = useRecapActive(key)
  return <>
    <WatchdogBadge sessionId={sessionId} />
    {curious && <span role="img" title="Curious mode on" aria-label="Curious mode on" className={curiousColor}><Compass className="size-3.5" aria-hidden="true" /></span>}
    {recap && <span role="img" title="Catch me up active" aria-label="Catch me up active" className={recapColor}><History className="size-3.5" aria-hidden="true" /></span>}
  </>
}
