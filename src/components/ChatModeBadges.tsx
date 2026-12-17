import { createContext, useContext, useMemo, type ReactNode } from "react"
import type { ActiveCuriosity, CuriousSession } from "../../shared/curiousMode"
import { History } from "lucide-react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { useStatusList } from "@/hooks/useWatchdogList"
import { curiousChanged, curiosityStyles, recapColor, useRecapActive } from "@/lib/chatModeStatus"
import { WatchdogBadge, WatchdogBadges } from "./WatchdogBadge"

const CuriousSessions = createContext<ReadonlyMap<string, ActiveCuriosity>>(new Map())

export function ChatStatusProvider({ children }: { children: ReactNode }) {
  const { items } = useStatusList<CuriousSession | string>("/api/curious-mode/?summary=1&levels=1", curiousChanged, "Curious status unavailable")
  const sessions = useMemo(() => {
    const levels = new Map<string, ActiveCuriosity>()
    for (const chat of items ?? []) {
      if (typeof chat === "string") levels.set(chat, "curious")
      else levels.set(chat.sessionId, chat.level)
    }
    return levels
  }, [items])
  return <CuriousSessions.Provider value={sessions}><WatchdogBadges>{children}</WatchdogBadges></CuriousSessions.Provider>
}

export function ChatStatusBadges({ sessionId }: { sessionId: string }) {
  const level = useContext(CuriousSessions).get(sessionId)
  const { icon: Icon, label, color } = curiosityStyles[level ?? "off"]
  const title = `Curiosity · ${label}`
  const key = useDeviceScopedKey(sessionId)
  const recap = useRecapActive(key)
  return <>
    <WatchdogBadge sessionId={sessionId} />
    {level && <span role="img" title={title} aria-label={title} className={color}><Icon className="size-3.5" aria-hidden="true" /></span>}
    {recap && <span role="img" title="Catch me up active" aria-label="Catch me up active" className={recapColor}><History className="size-3.5" aria-hidden="true" /></span>}
  </>
}
