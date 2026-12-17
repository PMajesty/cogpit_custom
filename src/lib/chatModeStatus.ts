import { Compass, Orbit, Telescope, type LucideIcon } from "lucide-react"
import type { CuriosityLevel } from "../../shared/curiousMode"
import { useCallback, useSyncExternalStore } from "react"

export const curiousChanged = "chat-curious-mode-changed"
export const curiosityStyles = {
  off: { label: "Off", icon: Compass, color: "text-muted-foreground", tint: "bg-muted" },
  curious: { label: "Curious", icon: Compass, color: "text-violet-700 dark:text-violet-300", tint: "bg-violet-500/15" },
  deep: { label: "Deep", icon: Telescope, color: "text-sky-700 dark:text-sky-300", tint: "bg-sky-500/15" },
  max: { label: "Max", icon: Orbit, color: "text-amber-800 dark:text-amber-300", tint: "bg-linear-to-br from-amber-400/25 to-orange-500/10" },
} satisfies Record<CuriosityLevel, { label: string; icon: LucideIcon; color: string; tint: string }>
export const recapColor = "text-cyan-700 dark:text-cyan-300"

// Each open panel and each in-flight request holds its own reference. A request
// can outlive the panel when the user moves to another chat.
const recapActivity = new Map<string, number>()
const events = new EventTarget()

export function trackRecap(key: string) {
  recapActivity.set(key, (recapActivity.get(key) ?? 0) + 1)
  events.dispatchEvent(new Event(key))
  return () => {
    const remaining = (recapActivity.get(key) ?? 1) - 1
    if (remaining) recapActivity.set(key, remaining)
    else recapActivity.delete(key)
    events.dispatchEvent(new Event(key))
  }
}

export function useRecapActive(key: string) {
  const subscribe = useCallback((changed: () => void) => {
    events.addEventListener(key, changed)
    return () => events.removeEventListener(key, changed)
  }, [key])
  return useSyncExternalStore(subscribe, () => recapActivity.has(key))
}
