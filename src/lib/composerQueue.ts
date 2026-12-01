import { useSyncExternalStore } from "react"

const key = "cogpit.queue-composer-messages"

export function queueComposerMessages(): boolean {
  try { return localStorage.getItem(key) === "true" } catch { return false }
}

export function setQueueComposerMessages(enabled: boolean) {
  localStorage.setItem(key, String(enabled))
  window.dispatchEvent(new Event(key))
}

function subscribe(listener: () => void) {
  window.addEventListener(key, listener)
  window.addEventListener("storage", listener)
  return () => {
    window.removeEventListener(key, listener)
    window.removeEventListener("storage", listener)
  }
}

export function useComposerQueue() {
  return useSyncExternalStore(subscribe, queueComposerMessages, () => false)
}
