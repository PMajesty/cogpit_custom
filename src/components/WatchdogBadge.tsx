import { createContext, useContext, useMemo, type ReactNode } from "react"
import { AlarmClock } from "lucide-react"
import type { WatchedChat } from "../../shared/contracts/watchdogs"
import { useWatchdogList } from "@/hooks/useWatchdogList"

const Counts = createContext<ReadonlyMap<string, number>>(new Map())

export function WatchdogBadges({ children }: { children: ReactNode }) {
  const { items } = useWatchdogList<WatchedChat>("/api/chat-watchdogs?summary=1")
  const counts = useMemo(() => new Map(items?.map(chat => [chat.sessionId, chat.count])), [items])
  return <Counts.Provider value={counts}>{children}</Counts.Provider>
}

export function WatchdogBadge({ sessionId }: { sessionId: string }) {
  const count = useContext(Counts).get(sessionId)
  if (!count) return null
  const label = count === 1 ? "1 watchdog scheduled" : `${count} watchdogs scheduled`
  return <span role="img" aria-label={label} title={label} className="inline-flex shrink-0 items-center text-muted-foreground">
    <AlarmClock className="size-3.5" aria-hidden="true" />
  </span>
}
