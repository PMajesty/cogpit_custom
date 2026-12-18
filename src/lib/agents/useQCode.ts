import { useCallback, useEffect, useRef, useState } from "react"
import type { QCodeChange, QCodeStatus } from "../../../shared/contracts/qcode"
import { authFetch } from "@/lib/auth"
import { isRemoteDeviceActive } from "@/lib/device"
import { readError } from "@/lib/httpJson"

const updates = new EventTarget()
const fallback = "Could not load QCode settings."

export function useQCode(instanceId: string, enabled: boolean) {
  const [status, setStatus] = useState<QCodeStatus>()
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const request = useRef<AbortController | null>(null)
  const path = `/api/qcode?instanceId=${encodeURIComponent(instanceId)}`
  const refresh = useCallback(async () => {
    if (isRemoteDeviceActive() || request.current) return
    const controller = request.current = new AbortController()
    setLoading(true)
    setError(undefined)
    try {
      const response = await authFetch(path, { signal: controller.signal })
      if (!response.ok) throw new Error(await readError(response, fallback))
      const data = await response.json()
      if (!controller.signal.aborted) setStatus(data)
    } catch (cause) {
      if (!controller.signal.aborted) {
        setStatus(current => current && { ...current, quota: undefined })
        setError(cause instanceof Error ? cause.message : fallback)
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setLoading(false)
      }
    }
  }, [path])

  useEffect(() => {
    if (!enabled) {
      setStatus(undefined)
      return
    }
    const stop = () => {
      request.current?.abort()
      request.current = null
    }
    const receive = (event: Event) => {
      stop()
      setLoading(false)
      setError(undefined)
      setStatus((event as CustomEvent<QCodeStatus>).detail)
    }
    updates.addEventListener(path, receive)
    void refresh()
    const timer = setInterval(refresh, 300_000)
    return () => {
      stop()
      clearInterval(timer)
      updates.removeEventListener(path, receive)
    }
  }, [enabled, path, refresh])

  async function save(change: QCodeChange) {
    if (saving || !status || isRemoteDeviceActive()) return false
    setSaving(true)
    setError(undefined)
    try {
      const response = await authFetch(path, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...change, activeId: status.activeId }),
      })
      if (!response.ok) {
        if (response.status === 409) void refresh()
        throw new Error(await readError(response, "Could not save QCode settings."))
      }
      updates.dispatchEvent(new CustomEvent(path, { detail: await response.json() }))
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save QCode settings.")
      return false
    } finally { setSaving(false) }
  }
  return { status, loading, saving, error, save, refresh, clearError: () => setError(undefined) }
}
