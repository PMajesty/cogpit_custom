import { useEffect, useState } from "react"
import { authFetch, jsonFetch } from "@/lib/auth"
import type { ModelHandoffStatus } from "../../shared/contracts/modelHandoff"

export function ModelHandoffControl({ sessionId, canInteract }: { sessionId: string; canInteract: boolean }) {
  const [status, setStatus] = useState<ModelHandoffStatus | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const endpoint = `/api/model-handoff/${encodeURIComponent(sessionId)}`
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    const refresh = async () => {
      if (document.hidden) return
      try {
        const response = await authFetch(endpoint, { signal: controller.signal, background: true })
        if (response.ok && active) setStatus(await response.json() as ModelHandoffStatus)
      } catch { /* The next visible poll retries; no transcript reload. */ }
    }
    void refresh()
    const timer = setInterval(() => { void refresh() }, 3000)
    return () => { active = false; controller.abort(); clearInterval(timer) }
  }, [endpoint])
  async function change(body: unknown) {
    setBusy(true)
    setError("")
    try {
      const response = await jsonFetch(endpoint, body)
      const result = await response.json() as ModelHandoffStatus & { error?: string }
      if (!response.ok) throw new Error(result.error ?? result.message ?? "Model handoff failed")
      setStatus(result)
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(false) }
  }
  if (!status) return null
  const temporary = ["switching", "temporary", "waiting"].includes(status.phase)
  return (
    <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1 text-xs text-muted-foreground" aria-live="polite">
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={status.enabled} disabled={!canInteract || busy || status.supported === false} onChange={(event) => { void change({ enabled: event.target.checked }) }} />
        Automatic model handoff
      </label>
      <span title={status.message}>{temporary ? `Temporary: ${status.temporaryModel} · returns to ${status.preferredModel}` : status.phase === "ready" ? "Ready" : status.message ?? status.phase}</span>
      {canInteract && status.preferredModel && !temporary && (
        <button className="underline underline-offset-2" disabled={busy} onClick={() => { void change({ action: "continue" }) }}>Continue with {status.temporaryModel}</button>
      )}
      {(error || status.phase === "error") && <span role="alert" className="text-destructive">{error || status.message}</span>}
      {canInteract && status.recoveryRequired && <button className="underline underline-offset-2" disabled={busy} onClick={() => { void change({ action: "restore" }) }}>Restore preferred model</button>}
    </div>
  )
}
