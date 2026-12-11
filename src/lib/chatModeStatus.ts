import { useCallback, useSyncExternalStore } from "react"

export const curiousChanged = "chat-curious-mode-changed"
export const curiousColor = "text-violet-700 dark:text-violet-300"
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
