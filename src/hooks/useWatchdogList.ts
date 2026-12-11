import { useEffect, useRef, useState } from "react"
import { authFetch } from "@/lib/auth"
import { useDeviceId } from "@/contexts/DevicePaneContext"
import { getActiveDeviceId } from "@/lib/device"

const changed = "chat-watchdogs-changed"

export function notifyWatchdogsChanged() {
  window.dispatchEvent(new Event(changed))
}

/** One request per mounted list, including changes made by another window or the CLI. */
export function useWatchdogList<T>(url: string) {
  return useStatusList<T>(url, changed, "Watchdog status unavailable")
}

export function useStatusList<T>(url: string, changeEvent: string, unavailable: string) {
  const device = useDeviceId()
  const [items, setItems] = useState<T[] | null>(null)
  const [error, setError] = useState("")
  const generation = useRef(0)
  useEffect(() => {
    let controller: AbortController | undefined
    async function load() {
      if (document.visibilityState === "hidden" || device !== getActiveDeviceId()) return
      controller?.abort()
      controller = new AbortController()
      const request = ++generation.current
      try {
        const response = await authFetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error(unavailable)
        const data = await response.json()
        if (!Array.isArray(data)) throw new Error(unavailable)
        if (request === generation.current) {
          setItems(data)
          setError("")
        }
      } catch {
        if (request === generation.current) {
          setError(unavailable)
          setItems(null)
        }
      }
    }
    void load()
    const timer = window.setInterval(load, 30000)
    window.addEventListener(changeEvent, load)
    window.addEventListener("focus", load)
    document.addEventListener("visibilitychange", load)
    return () => {
      generation.current++
      controller?.abort()
      window.clearInterval(timer)
      window.removeEventListener(changeEvent, load)
      window.removeEventListener("focus", load)
      document.removeEventListener("visibilitychange", load)
    }
  }, [url, device, changeEvent, unavailable])
  return { items, error }
}
